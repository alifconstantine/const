use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::protocol::MediaPayload;

const ARTWORK_SIZE: u32 = 128;
const MAX_THUMBNAIL_BYTES: usize = 8 * 1024 * 1024;
const ACTIVE_POLL_INTERVAL: Duration = Duration::from_millis(500);
const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(1400);
const TICKS_PER_SEC: f64 = 10_000_000.0;
const WINDOWS_TO_UNIX_EPOCH_TICKS: i64 = 116_444_736_000_000_000;

#[derive(Clone, Debug)]
pub enum MediaCmd {
    Toggle,
    Next,
    Prev,
    SeekFraction(f64),
    SeekDelta(f64),
    Refresh,
    Quit,
}

#[cfg(windows)]
pub fn run_media_worker<F>(rx: mpsc::Receiver<MediaCmd>, mut emit: F)
where
    F: FnMut(MediaPayload),
{
    use base64::Engine as _;
    use image::codecs::jpeg::JpegEncoder;
    use image::{ColorType, imageops::FilterType};
    use std::io::Cursor;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize};

    struct RoGuard(bool);
    impl Drop for RoGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { RoUninitialize() };
            }
        }
    }

    #[derive(Default)]
    struct Cache {
        track_key: (String, String, String, String),
        attempts: u8,
        artwork_data_url: Option<String>,
        sent_artwork_for_key: bool,
        last_pos_ticks: i64,
        last_updated_ticks: i64,
        anchor_pos: f64,
        anchor_at: Option<Instant>,
        was_playing: bool,
    }

    fn clean_app_name(raw: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        let lower = trimmed.to_ascii_lowercase();
        for (needle, label) in [
            ("spotify", "Spotify"),
            ("chrome", "Chrome"),
            ("msedge", "Edge"),
            ("firefox", "Firefox"),
            ("brave", "Brave"),
            ("vlc", "VLC"),
            ("applemusic", "Apple Music"),
            ("itunes", "iTunes"),
            ("foobar", "foobar2000"),
            ("music.ui", "Media Player"),
            ("zune", "Media Player"),
        ] {
            if lower.contains(needle) {
                return (*label).to_string();
            }
        }
        trimmed
            .split(['!', '\\', '/'])
            .next_back()
            .unwrap_or(trimmed)
            .strip_suffix(".exe")
            .unwrap_or(trimmed)
            .to_string()
    }

    fn request_manager() -> Option<GlobalSystemMediaTransportControlsSessionManager> {
        GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get())
            .ok()
    }

    fn pick_session(
        mgr: &GlobalSystemMediaTransportControlsSessionManager,
    ) -> Option<GlobalSystemMediaTransportControlsSession> {
        let current = mgr.GetCurrentSession().ok();
        if let Some(ref s) = current
            && let Ok(info) = s.GetPlaybackInfo()
            && info.PlaybackStatus().ok()
                == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
        {
            return current;
        }
        if let Ok(sessions) = mgr.GetSessions() {
            let count = sessions.Size().unwrap_or(0);
            for i in 0..count {
                if let Ok(s) = sessions.GetAt(i)
                    && let Ok(info) = s.GetPlaybackInfo()
                    && info.PlaybackStatus().ok()
                        == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                {
                    return Some(s);
                }
            }
        }
        current
    }

    fn current_win_utc_ticks() -> Option<i64> {
        let d = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
        let unix =
            (d.as_secs() as i64).saturating_mul(10_000_000) + (d.subsec_nanos() / 100) as i64;
        Some(unix.saturating_add(WINDOWS_TO_UNIX_EPOCH_TICKS))
    }

    fn fetch_artwork_data_url(
        props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
    ) -> Option<String> {
        let thumb = props.Thumbnail().ok()?;
        let stream = thumb.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as usize;
        if size == 0 || size > MAX_THUMBNAIL_BYTES {
            return None;
        }
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        let mut bytes = Vec::with_capacity(size.min(MAX_THUMBNAIL_BYTES));
        while bytes.len() < size {
            let remaining = (size - bytes.len()).min(64 * 1024) as u32;
            let loaded = reader.LoadAsync(remaining).ok()?.get().ok()? as usize;
            if loaded == 0 {
                break;
            }
            let mut chunk = vec![0u8; loaded];
            reader.ReadBytes(&mut chunk).ok()?;
            bytes.extend_from_slice(&chunk);
        }
        if bytes.is_empty() {
            return None;
        }

        let img = image::load_from_memory(&bytes).ok()?;
        let resized = img
            .resize_to_fill(ARTWORK_SIZE, ARTWORK_SIZE, FilterType::Triangle)
            .to_rgb8();
        let mut jpeg = Vec::with_capacity(16 * 1024);
        let mut enc = JpegEncoder::new_with_quality(Cursor::new(&mut jpeg), 78);
        enc.encode(
            resized.as_raw(),
            resized.width(),
            resized.height(),
            ColorType::Rgb8.into(),
        )
        .ok()?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&jpeg);
        Some(format!("data:image/jpeg;base64,{b64}"))
    }

    fn poll_once(
        mgr: &GlobalSystemMediaTransportControlsSessionManager,
        cache: &mut Cache,
        force: bool,
    ) -> Option<(MediaPayload, bool)> {
        let Some(session) = pick_session(mgr) else {
            let was_active = !cache.track_key.1.is_empty() || cache.was_playing;
            *cache = Cache::default();
            if force || was_active {
                return Some((MediaPayload::default(), false));
            }
            return None;
        };

        let raw_aumid = session
            .SourceAppUserModelId()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();
        let source_app = clean_app_name(&raw_aumid);

        let (playing, status_active, can_next, can_prev, controls_seek, rate) =
            match session.GetPlaybackInfo() {
                Ok(info) => {
                    let st = info.PlaybackStatus().ok();
                    let playing = st
                        == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
                    let status_active = matches!(
                        st,
                        Some(
                            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                                | GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused
                                | GlobalSystemMediaTransportControlsSessionPlaybackStatus::Changing
                                | GlobalSystemMediaTransportControlsSessionPlaybackStatus::Opened
                        )
                    );
                    let controls = info.Controls().ok();
                    let can_next = controls
                        .as_ref()
                        .and_then(|c| c.IsNextEnabled().ok())
                        .unwrap_or(true);
                    let can_prev = controls
                        .as_ref()
                        .and_then(|c| c.IsPreviousEnabled().ok())
                        .unwrap_or(true);
                    let can_seek = controls
                        .as_ref()
                        .and_then(|c| c.IsPlaybackPositionEnabled().ok())
                        .unwrap_or(false);
                    let rate = info
                        .PlaybackRate()
                        .and_then(|r| r.Value())
                        .unwrap_or(1.0)
                        .clamp(0.25, 4.0);
                    (playing, status_active, can_next, can_prev, can_seek, rate)
                }
                Err(_) => (false, false, false, false, false, 1.0),
            };

        let props = session
            .TryGetMediaPropertiesAsync()
            .and_then(|op| op.get())
            .ok();
        let (title, artist, album) = match &props {
            Some(p) => (
                p.Title()
                    .map(|s| s.to_string_lossy().trim().to_string())
                    .unwrap_or_default(),
                p.Artist()
                    .map(|s| s.to_string_lossy().trim().to_string())
                    .unwrap_or_default(),
                p.AlbumTitle()
                    .map(|s| s.to_string_lossy().trim().to_string())
                    .unwrap_or_default(),
            ),
            None => (String::new(), String::new(), String::new()),
        };

        let active = status_active || !title.is_empty() || !artist.is_empty();
        if !active {
            let was_active = !cache.track_key.1.is_empty() || cache.was_playing;
            *cache = Cache::default();
            if force || was_active {
                return Some((MediaPayload::default(), false));
            }
            return None;
        }

        let track_key = (raw_aumid, title.clone(), artist.clone(), album.clone());
        let track_changed = cache.track_key != track_key;
        if track_changed {
            cache.track_key = track_key;
            cache.attempts = 0;
            cache.artwork_data_url = None;
            cache.sent_artwork_for_key = false;
            cache.last_pos_ticks = -1;
            cache.last_updated_ticks = -1;
            cache.anchor_pos = 0.0;
            cache.anchor_at = Some(Instant::now());
        }

        if cache.artwork_data_url.is_none() && cache.attempts < 10 {
            cache.attempts += 1;
            if let Some(p) = &props
                && let Some(url) = fetch_artwork_data_url(p)
            {
                cache.artwork_data_url = Some(url);
            }
        }

        let (pos_secs, duration_secs) = match session.GetTimelineProperties() {
            Ok(tl) => {
                let start = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
                let end = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
                let max_seek = tl.MaxSeekTime().map(|t| t.Duration).unwrap_or(0);
                let pos_ticks = tl.Position().map(|t| t.Duration).unwrap_or(0);
                let updated_ticks = tl.LastUpdatedTime().map(|t| t.UniversalTime).unwrap_or(0);

                let effective_end = end.max(max_seek);
                let dur = ((effective_end - start).max(0)) as f64 / TICKS_PER_SEC;
                let mut raw_pos = ((pos_ticks - start).max(0)) as f64 / TICKS_PER_SEC;
                if playing
                    && updated_ticks > 0
                    && let Some(now_ticks) = current_win_utc_ticks()
                {
                    let elapsed = (now_ticks - updated_ticks) as f64 / TICKS_PER_SEC;
                    if (0.0..=3600.0).contains(&elapsed) {
                        raw_pos += elapsed * rate;
                    }
                }
                if dur > 0.5 {
                    raw_pos = raw_pos.clamp(0.0, dur);
                }

                let now = Instant::now();
                let raw_changed =
                    pos_ticks != cache.last_pos_ticks || updated_ticks != cache.last_updated_ticks;
                let est = if cache.was_playing {
                    cache.anchor_pos
                        + cache
                            .anchor_at
                            .map(|t| now.saturating_duration_since(t).as_secs_f64())
                            .unwrap_or(0.0)
                            * rate
                } else {
                    cache.anchor_pos
                };
                let resolved = if playing {
                    if raw_changed
                        && (raw_pos > 0.05 || pos_ticks > 0 || (raw_pos - est).abs() > 2.0)
                    {
                        cache.anchor_pos = raw_pos;
                        cache.anchor_at = Some(now);
                        raw_pos
                    } else if !cache.was_playing || (raw_pos > 0.05 && (raw_pos - est).abs() > 2.0)
                    {
                        cache.anchor_pos = if raw_pos > 0.05 { raw_pos } else { est };
                        cache.anchor_at = Some(now);
                        cache.anchor_pos
                    } else {
                        est
                    }
                } else {
                    cache.anchor_pos = if raw_changed && raw_pos > 0.05 {
                        raw_pos
                    } else {
                        est
                    };
                    cache.anchor_at = Some(now);
                    cache.anchor_pos
                };
                cache.last_pos_ticks = pos_ticks;
                cache.last_updated_ticks = updated_ticks;
                let final_pos = if dur > 0.5 {
                    resolved.clamp(0.0, dur)
                } else {
                    resolved.max(0.0)
                };
                ((final_pos * 2.0).round() / 2.0, (dur * 2.0).round() / 2.0)
            }
            Err(_) => (0.0, 0.0),
        };
        cache.was_playing = playing;

        let include_art =
            force || (!cache.sent_artwork_for_key && cache.artwork_data_url.is_some());
        if include_art {
            cache.sent_artwork_for_key = true;
        }

        let payload = MediaPayload {
            active,
            playing,
            title,
            artist,
            album,
            source_app,
            position_secs: pos_secs,
            duration_secs,
            can_next,
            can_prev,
            can_seek: controls_seek && duration_secs > 0.5,
            artwork_data_url: if include_art {
                cache.artwork_data_url.clone()
            } else {
                None
            },
            track_changed,
        };
        Some((payload, playing))
    }

    fn exec_cmd(mgr: &GlobalSystemMediaTransportControlsSessionManager, cmd: &MediaCmd) {
        let Some(session) = pick_session(mgr) else {
            return;
        };
        match cmd {
            MediaCmd::Toggle => {
                if let Ok(op) = session.TryTogglePlayPauseAsync() {
                    let _ = op.get();
                }
            }
            MediaCmd::Next => {
                if let Ok(op) = session.TrySkipNextAsync() {
                    let _ = op.get();
                }
            }
            MediaCmd::Prev => {
                if let Ok(op) = session.TrySkipPreviousAsync() {
                    let _ = op.get();
                }
            }
            MediaCmd::SeekFraction(frac) => {
                if let Ok(tl) = session.GetTimelineProperties() {
                    let start = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
                    let end = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
                    let max_seek = tl.MaxSeekTime().map(|t| t.Duration).unwrap_or(0);
                    let eff_end = end.max(max_seek);
                    let dur = (eff_end - start).max(0);
                    if dur > 0 {
                        let target = start + ((dur as f64) * frac.clamp(0.0, 1.0)).round() as i64;
                        if let Ok(op) = session.TryChangePlaybackPositionAsync(target) {
                            let _ = op.get();
                        }
                    }
                }
            }
            MediaCmd::SeekDelta(delta_secs) => {
                if let Ok(tl) = session.GetTimelineProperties() {
                    let start = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
                    let end = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
                    let max_seek = tl.MaxSeekTime().map(|t| t.Duration).unwrap_or(0);
                    let eff_end = end.max(max_seek);
                    let pos = tl.Position().map(|t| t.Duration).unwrap_or(start);
                    let delta_ticks = (*delta_secs * TICKS_PER_SEC).round() as i64;
                    let target = pos.saturating_add(delta_ticks).clamp(start, eff_end);
                    if let Ok(op) = session.TryChangePlaybackPositionAsync(target) {
                        let _ = op.get();
                    }
                }
            }
            MediaCmd::Refresh | MediaCmd::Quit => {}
        }
    }

    let _ro = RoGuard(unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok());
    let mut mgr = request_manager();
    let mut cache = Cache::default();
    let mut last_emitted: Option<MediaPayload> = None;
    let mut force_next = true;

    loop {
        if mgr.is_none() {
            mgr = request_manager();
        }
        let mut is_playing = false;
        if let Some(ref m) = mgr
            && let Some((payload, playing)) = poll_once(m, &mut cache, force_next)
        {
            is_playing = playing;
            let should_emit = force_next
                || payload.track_changed
                || payload.artwork_data_url.is_some()
                || last_emitted.as_ref() != Some(&payload);
            if should_emit {
                emit(payload.clone());
                last_emitted = Some(payload);
            }
        }
        force_next = false;

        let wait = if is_playing {
            ACTIVE_POLL_INTERVAL
        } else {
            IDLE_POLL_INTERVAL
        };
        match rx.recv_timeout(wait) {
            Ok(MediaCmd::Quit) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Ok(MediaCmd::Refresh) => {
                force_next = true;
            }
            Ok(cmd) => {
                if mgr.is_none() {
                    mgr = request_manager();
                }
                if let Some(ref m) = mgr {
                    exec_cmd(m, &cmd);
                }
                std::thread::sleep(Duration::from_millis(60));
                force_next = true;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

#[cfg(not(windows))]
pub fn run_media_worker<F>(rx: mpsc::Receiver<MediaCmd>, mut emit: F)
where
    F: FnMut(MediaPayload),
{
    emit(MediaPayload::default());
    while let Ok(cmd) = rx.recv() {
        if matches!(cmd, MediaCmd::Quit) {
            break;
        }
    }
}
