#![cfg(windows)]

use std::collections::HashMap;
use std::mem::ManuallyDrop;
use std::time::{Duration, Instant};

use base64::Engine as _;
use windows::Graphics::Capture::{
    Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HGLOBAL, HMODULE, LPARAM, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
    D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_ContainerFormatJpeg, GUID_WICPixelFormat24bppBGR,
    IWICBitmapFrameEncode, IWICImagingFactory, WICBitmapEncoderNoCache,
};
use windows::Win32::System::Com::StructuredStorage::{
    CreateStreamOnHGlobal, IPropertyBag2, PROPBAG2,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, CoCreateInstance, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
};
use windows::Win32::System::Variant::{VARIANT, VARIANT_0, VARIANT_0_0, VARIANT_0_0_0, VT_R4};
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;
use windows::core::{BOOL, GUID, Interface, PWSTR, w};

use crate::frame::{self, Bgra, DEFAULT_MAX_WIDTH, FrameGate};
use crate::probe;
use crate::protocol::{CaptureOutput, MonitorInfo};

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
const FIRST_FRAME_WAIT: Duration = Duration::from_secs(2);

fn err(what: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |e| format!("capture: {what}: {e}")
}

struct D3d {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    winrt: IDirect3DDevice,
}

impl D3d {
    fn new() -> Result<Self, String> {
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        }
        .map_err(err("D3D11CreateDevice"))?;
        let device = device.ok_or("capture: missing D3D11 device")?;
        let context = context.ok_or("capture: missing D3D11 context")?;
        let guard: ID3D11Multithread = context.cast().map_err(err("ID3D11Multithread"))?;
        let _ = unsafe { guard.SetMultithreadProtected(true) };
        let dxgi: IDXGIDevice = device.cast().map_err(err("IDXGIDevice"))?;
        let winrt: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
            .and_then(|i| i.cast())
            .map_err(err("CreateDirect3D11DeviceFromDXGIDevice"))?;
        Ok(Self {
            device,
            context,
            winrt,
        })
    }

    fn readback(&self, texture: &ID3D11Texture2D, size: SizeInt32) -> Result<Bgra, String> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            texture.GetDesc(&mut desc);
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging: Option<ID3D11Texture2D> = None;
            self.device
                .CreateTexture2D(&desc, None, Some(&mut staging))
                .map_err(err("CreateTexture2D staging"))?;
            let staging = staging.ok_or("capture: missing staging texture")?;
            self.context.CopyResource(&staging, texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(err("Map staging"))?;
            let w = (size.Width.max(1) as u32).min(desc.Width);
            let h = (size.Height.max(1) as u32).min(desc.Height);
            let pitch = mapped.RowPitch as usize;
            let row = (w as usize) * 4;
            let res = if mapped.pData.is_null() || h == 0 || row == 0 || pitch < row {
                Err("capture: invalid staging readback".into())
            } else {
                let len = pitch * (h as usize - 1) + row;
                let bytes = std::slice::from_raw_parts(mapped.pData as *const u8, len);
                Bgra::from_rows(w, h, pitch, bytes)
            };
            self.context.Unmap(&staging, 0);
            res
        }
    }
}

struct WicJpeg {
    factory: IWICImagingFactory,
}

impl WicJpeg {
    fn new() -> Result<Self, String> {
        let factory = unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
            .map_err(err("IWICImagingFactory"))?;
        Ok(Self { factory })
    }

    fn encode(&self, img: &Bgra, quality: f32) -> Result<Vec<u8>, String> {
        let (stride, rows) = frame::to_bgr24(img);
        let q = quality.clamp(0.2, 0.98);
        unsafe {
            let stream = CreateStreamOnHGlobal(HGLOBAL::default(), true).map_err(err("WIC stream"))?;
            let encoder = self
                .factory
                .CreateEncoder(&GUID_ContainerFormatJpeg, std::ptr::null())
                .map_err(err("WIC JPEG encoder"))?;
            encoder
                .Initialize(&stream, WICBitmapEncoderNoCache)
                .map_err(err("WIC encoder init"))?;
            let mut frame_enc: Option<IWICBitmapFrameEncode> = None;
            let mut props: Option<IPropertyBag2> = None;
            encoder
                .CreateNewFrame(&mut frame_enc, &mut props)
                .map_err(err("WIC CreateNewFrame"))?;
            let frame_enc = frame_enc.ok_or("capture: WIC returned no frame encoder")?;
            if let Some(props) = &props {
                let name = w!("ImageQuality");
                let bag = PROPBAG2 {
                    pstrName: PWSTR(name.as_ptr() as *mut u16),
                    ..Default::default()
                };
                let value = VARIANT {
                    Anonymous: VARIANT_0 {
                        Anonymous: ManuallyDrop::new(VARIANT_0_0 {
                            vt: VT_R4,
                            Anonymous: VARIANT_0_0_0 { fltVal: q },
                            ..Default::default()
                        }),
                    },
                };
                props.Write(1, &bag, &value).map_err(err("WIC ImageQuality"))?;
            }
            frame_enc
                .Initialize(props.as_ref())
                .map_err(err("WIC frame init"))?;
            frame_enc
                .SetSize(img.width, img.height)
                .map_err(err("WIC SetSize"))?;
            let mut format: GUID = GUID_WICPixelFormat24bppBGR;
            frame_enc
                .SetPixelFormat(&mut format)
                .map_err(err("WIC SetPixelFormat"))?;
            if format != GUID_WICPixelFormat24bppBGR {
                return Err("capture: WIC rejected 24bppBGR".into());
            }
            frame_enc
                .WritePixels(img.height, stride, &rows)
                .map_err(err("WIC WritePixels"))?;
            frame_enc.Commit().map_err(err("WIC frame commit"))?;
            encoder.Commit().map_err(err("WIC encoder commit"))?;

            let mut stat = STATSTG::default();
            stream.Stat(&mut stat, STATFLAG_NONAME).map_err(err("WIC stat"))?;
            let len = usize::try_from(stat.cbSize).map_err(|_| "capture: JPEG too large")?;
            stream.Seek(0, STREAM_SEEK_SET, None).map_err(err("WIC seek"))?;
            let mut out = vec![0u8; len];
            let mut read = 0u32;
            stream
                .Read(out.as_mut_ptr().cast(), len as u32, Some(&mut read))
                .ok()
                .map_err(err("WIC read"))?;
            out.truncate(read as usize);
            Ok(out)
        }
    }
}

struct CaptureStream {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    size: SizeInt32,
    last: Option<Bgra>,
}

impl CaptureStream {
    fn open(d3d: &D3d, item: GraphicsCaptureItem) -> Result<Self, String> {
        let size = item.Size().map_err(err("item.Size"))?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&d3d.winrt, FORMAT, 2, size)
            .map_err(err("CreateFreeThreaded"))?;
        let session = pool
            .CreateCaptureSession(&item)
            .map_err(err("CreateCaptureSession"))?;
        session.StartCapture().map_err(err("StartCapture"))?;
        Ok(Self {
            pool,
            session,
            size,
            last: None,
        })
    }

    fn latest(&mut self, d3d: &D3d) -> Result<Bgra, String> {
        let deadline = Instant::now()
            + if self.last.is_none() {
                FIRST_FRAME_WAIT
            } else {
                Duration::ZERO
            };
        loop {
            let mut newest = None;
            while let Ok(f) = self.pool.TryGetNextFrame() {
                if let Some(old) = newest.replace(f) {
                    let _ = old.Close();
                }
            }
            if let Some(f) = newest {
                let content = f.ContentSize().map_err(err("ContentSize"))?;
                if !frame::has_pixels(content.Width, content.Height) {
                    let _ = f.Close();
                } else {
                    let surface = f.Surface().map_err(err("Surface"))?;
                    let access: IDirect3DDxgiInterfaceAccess =
                        surface.cast().map_err(err("IDirect3DDxgiInterfaceAccess"))?;
                    let texture: ID3D11Texture2D =
                        unsafe { access.GetInterface() }.map_err(err("GetInterface"))?;
                    let img = d3d.readback(&texture, content);
                    let _ = f.Close();
                    if content.Width != self.size.Width || content.Height != self.size.Height {
                        self.pool
                            .Recreate(&d3d.winrt, FORMAT, 2, content)
                            .map_err(err("Recreate pool"))?;
                        self.size = content;
                    }
                    self.last = Some(img?);
                }
            }
            if self.last.is_some() || Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        self.last
            .clone()
            .ok_or_else(|| "capture: WGC timed out waiting for frame".into())
    }
}

impl Drop for CaptureStream {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

#[derive(Clone, Copy)]
struct Monitor {
    handle: HMONITOR,
    primary: bool,
    rect: [i32; 4],
}

unsafe extern "system" fn collect_monitor(
    m: HMONITOR,
    _: HDC,
    _: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    let out = unsafe { &mut *(lparam.0 as *mut Vec<Monitor>) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(m, &mut info) }.as_bool() {
        let primary = (info.dwFlags & MONITORINFOF_PRIMARY) != 0;
        let r = info.rcMonitor;
        out.push(Monitor {
            handle: m,
            primary,
            rect: [r.left, r.top, (r.right - r.left).max(1), (r.bottom - r.top).max(1)],
        });
    }
    BOOL(1)
}

fn enum_monitors() -> Vec<Monitor> {
    let mut found: Vec<Monitor> = Vec::new();
    let _ = unsafe {
        EnumDisplayMonitors(
            None,
            None,
            Some(collect_monitor),
            LPARAM(&mut found as *mut _ as isize),
        )
    };
    found.sort_by_key(|m| if m.primary { 0 } else { 1 });
    found
}

pub struct WinCapture {
    d3d: D3d,
    jpeg: WicJpeg,
    streams: HashMap<isize, CaptureStream>,
    gate: FrameGate,
}

impl WinCapture {
    pub fn new() -> Result<Self, String> {
        if !GraphicsCaptureSession::IsSupported().unwrap_or(false) {
            return Err("capture: Windows.Graphics.Capture is not supported on this OS".into());
        }
        Ok(Self {
            d3d: D3d::new()?,
            jpeg: WicJpeg::new()?,
            streams: HashMap::new(),
            gate: FrameGate::new(),
        })
    }

    pub fn reset_gate(&mut self) {
        self.gate.reset();
    }

    pub fn list_monitors(&self) -> Vec<MonitorInfo> {
        enum_monitors()
            .into_iter()
            .enumerate()
            .map(|(i, m)| MonitorInfo {
                id: i as u32 + 1,
                primary: m.primary,
                rect: m.rect,
            })
            .collect()
    }

    fn interop() -> Result<IGraphicsCaptureItemInterop, String> {
        windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(err("IGraphicsCaptureItemInterop"))
    }

    pub fn grab(
        &mut self,
        display: u32,
        max_width: Option<u32>,
        quality: Option<f32>,
        force: bool,
        private_pid: Option<u32>,
    ) -> Result<CaptureOutput, String> {
        let t0 = Instant::now();
        let monitors = enum_monitors();
        let mon = *monitors
            .get(display.saturating_sub(1) as usize)
            .ok_or("capture: display index out of range")?;

        let raw = if let Some(pid) = private_pid {
            // Private Mode: strict per-PID window capture composited onto black.
            // Fails closed (no monitor fallback) if no visible windows exist.
            let target_start = probe::start_time(pid)
                .ok_or("capture: private_pid process has exited")?;
            let windows: Vec<_> = probe::list_windows()
                .into_iter()
                .filter(|w| w.pid == pid && w.start_time == target_start)
                .collect();
            if windows.is_empty() {
                return Err("capture: private_pid has no visible window".into());
            }
            let mut canvas = Bgra::black(mon.rect[2] as u32, mon.rect[3] as u32);
            for w in windows.into_iter().rev() {
                if !self.streams.contains_key(&w.hwnd) {
                    let item: GraphicsCaptureItem =
                        unsafe { Self::interop()?.CreateForWindow(probe::hwnd(w.hwnd)) }
                            .map_err(err("CreateForWindow"))?;
                    self.streams.insert(w.hwnd, CaptureStream::open(&self.d3d, item)?);
                }
                let win_img = self.streams.get_mut(&w.hwnd).unwrap().latest(&self.d3d)?;
                frame::blit_into(&mut canvas, &win_img, w.rect[0] - mon.rect[0], w.rect[1] - mon.rect[1]);
            }
            canvas
        } else {
            let key = -(display as isize);
            if !self.streams.contains_key(&key) {
                let item: GraphicsCaptureItem =
                    unsafe { Self::interop()?.CreateForMonitor(mon.handle) }
                        .map_err(err("CreateForMonitor"))?;
                self.streams.insert(key, CaptureStream::open(&self.d3d, item)?);
            }
            self.streams.get_mut(&key).unwrap().latest(&self.d3d)?
        };

        let scaled = frame::downscale(raw, max_width.unwrap_or(DEFAULT_MAX_WIDTH));
        let diff = self.gate.evaluate(&scaled);
        if !diff.changed && !force {
            return Ok(CaptureOutput {
                changed: false,
                width: scaled.width,
                height: scaled.height,
                mad: diff.mad,
                changed_rect: None,
                jpeg_base64: None,
                capture_ms: t0.elapsed().as_millis() as u64,
            });
        }

        let jpeg = self.jpeg.encode(&scaled, quality.unwrap_or(0.78))?;
        let jpeg_base64 = base64::engine::general_purpose::STANDARD.encode(jpeg);
        Ok(CaptureOutput {
            changed: true,
            width: scaled.width,
            height: scaled.height,
            mad: diff.mad,
            changed_rect: diff.changed_rect,
            jpeg_base64: Some(jpeg_base64),
            capture_ms: t0.elapsed().as_millis() as u64,
        })
    }
}
