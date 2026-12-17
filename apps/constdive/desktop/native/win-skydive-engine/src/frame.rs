pub const DEFAULT_MAX_WIDTH: u32 = 1440;
pub const GRID_W: usize = 256;
pub const GRID_H: usize = 160;
pub const DEFAULT_MAD_THRESHOLD: f32 = 1.8;
pub const DEFAULT_CELL_DIFF: u8 = 6;

#[derive(Debug, Clone)]
pub struct Bgra {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl Bgra {
    pub fn black(width: u32, height: u32) -> Self {
        let len = (width as usize) * (height as usize) * 4;
        Self {
            width,
            height,
            data: vec![0u8; len],
        }
    }

    pub fn from_rows(width: u32, height: u32, pitch: usize, rows: &[u8]) -> Result<Self, String> {
        let row_bytes = (width as usize) * 4;
        if width == 0 || height == 0 || pitch < row_bytes {
            return Err("frame: invalid dimensions or pitch".into());
        }
        let needed = pitch * (height as usize - 1) + row_bytes;
        if rows.len() < needed {
            return Err("frame: buffer shorter than expected rows".into());
        }
        let mut data = Vec::with_capacity(row_bytes * height as usize);
        for y in 0..height as usize {
            let start = y * pitch;
            data.extend_from_slice(&rows[start..start + row_bytes]);
        }
        Ok(Self {
            width,
            height,
            data,
        })
    }
}

pub fn has_pixels(w: i32, h: i32) -> bool {
    w > 0 && h > 0
}

pub fn downscale(src: Bgra, max_width: u32) -> Bgra {
    if max_width == 0 || src.width <= max_width || src.width == 0 || src.height == 0 {
        return src;
    }
    let dst_w = max_width;
    let dst_h = ((src.height as u64 * dst_w as u64) / src.width as u64).max(1) as u32;
    let mut out = vec![0u8; (dst_w as usize) * (dst_h as usize) * 4];
    for y in 0..dst_h {
        let sy = ((y as u64 * src.height as u64) / dst_h as u64).min(src.height as u64 - 1) as usize;
        let src_row = sy * (src.width as usize) * 4;
        let dst_row = (y as usize) * (dst_w as usize) * 4;
        for x in 0..dst_w {
            let sx = ((x as u64 * src.width as u64) / dst_w as u64).min(src.width as u64 - 1) as usize;
            let si = src_row + sx * 4;
            let di = dst_row + (x as usize) * 4;
            out[di..di + 4].copy_from_slice(&src.data[si..si + 4]);
        }
    }
    Bgra {
        width: dst_w,
        height: dst_h,
        data: out,
    }
}

pub fn blit_into(dst: &mut Bgra, src: &Bgra, dst_x: i32, dst_y: i32) {
    if dst.width == 0 || dst.height == 0 || src.width == 0 || src.height == 0 {
        return;
    }
    for sy in 0..src.height as i32 {
        let ty = dst_y + sy;
        if ty < 0 || ty >= dst.height as i32 {
            continue;
        }
        let sx_start = (-dst_x).max(0);
        let sx_end = (dst.width as i32 - dst_x).min(src.width as i32);
        if sx_end <= sx_start {
            continue;
        }
        let count = (sx_end - sx_start) as usize * 4;
        let s_off = (sy as usize * src.width as usize + sx_start as usize) * 4;
        let d_off = (ty as usize * dst.width as usize + (dst_x + sx_start) as usize) * 4;
        dst.data[d_off..d_off + count].copy_from_slice(&src.data[s_off..s_off + count]);
    }
}

pub fn to_bgr24(img: &Bgra) -> (u32, Vec<u8>) {
    let pixel_count = (img.width as usize) * (img.height as usize);
    let stride = img.width * 3;
    let mut bgr = Vec::with_capacity(pixel_count * 3);
    for px in img.data.chunks_exact(4).take(pixel_count) {
        bgr.push(px[0]);
        bgr.push(px[1]);
        bgr.push(px[2]);
    }
    (stride, bgr)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GateDiff {
    pub changed: bool,
    pub mad: f32,
    pub changed_rect: Option<[u32; 4]>,
}

/// Fast 256×160 luma grid diff detector to skip unchanged screen frames.
#[derive(Debug, Default)]
pub struct FrameGate {
    prev: Option<Vec<u8>>,
    prev_dims: (u32, u32),
}

impl FrameGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self) {
        self.prev = None;
        self.prev_dims = (0, 0);
    }

    pub fn evaluate(&mut self, frame: &Bgra) -> GateDiff {
        let grid = sample_luma_grid(frame);
        let dims = (frame.width, frame.height);
        let Some(prev) = &self.prev else {
            self.prev = Some(grid);
            self.prev_dims = dims;
            return GateDiff {
                changed: true,
                mad: 255.0,
                changed_rect: Some([0, 0, frame.width, frame.height]),
            };
        };

        if self.prev_dims != dims || prev.len() != grid.len() {
            self.prev = Some(grid);
            self.prev_dims = dims;
            return GateDiff {
                changed: true,
                mad: 255.0,
                changed_rect: Some([0, 0, frame.width, frame.height]),
            };
        }

        let mut sum_diff: u64 = 0;
        let mut min_gx = GRID_W;
        let mut max_gx = 0usize;
        let mut min_gy = GRID_H;
        let mut max_gy = 0usize;
        let mut any_cell = false;

        for gy in 0..GRID_H {
            for gx in 0..GRID_W {
                let idx = gy * GRID_W + gx;
                let d = grid[idx].abs_diff(prev[idx]);
                sum_diff += d as u64;
                if d >= DEFAULT_CELL_DIFF {
                    any_cell = true;
                    min_gx = min_gx.min(gx);
                    max_gx = max_gx.max(gx);
                    min_gy = min_gy.min(gy);
                    max_gy = max_gy.max(gy);
                }
            }
        }

        let mad = sum_diff as f32 / (GRID_W * GRID_H) as f32;
        let changed = any_cell || mad >= DEFAULT_MAD_THRESHOLD;
        let changed_rect = if any_cell && frame.width > 0 && frame.height > 0 {
            let x1 = ((min_gx as u64 * frame.width as u64) / GRID_W as u64) as u32;
            let y1 = ((min_gy as u64 * frame.height as u64) / GRID_H as u64) as u32;
            let x2 = (((max_gx as u64 + 1) * frame.width as u64) / GRID_W as u64)
                .min(frame.width as u64) as u32;
            let y2 = (((max_gy as u64 + 1) * frame.height as u64) / GRID_H as u64)
                .min(frame.height as u64) as u32;
            Some([x1, y1, x2.saturating_sub(x1).max(1), y2.saturating_sub(y1).max(1)])
        } else if changed {
            Some([0, 0, frame.width, frame.height])
        } else {
            None
        };

        if changed {
            self.prev = Some(grid);
            self.prev_dims = dims;
        }

        GateDiff {
            changed,
            mad,
            changed_rect,
        }
    }
}

fn sample_luma_grid(frame: &Bgra) -> Vec<u8> {
    let mut out = vec![0u8; GRID_W * GRID_H];
    if frame.width == 0 || frame.height == 0 || frame.data.len() < 4 {
        return out;
    }
    for gy in 0..GRID_H {
        let sy = ((gy as u64 * frame.height as u64) / GRID_H as u64)
            .min(frame.height as u64 - 1) as usize;
        let row_off = sy * (frame.width as usize) * 4;
        for gx in 0..GRID_W {
            let sx = ((gx as u64 * frame.width as u64) / GRID_W as u64)
                .min(frame.width as u64 - 1) as usize;
            let idx = row_off + sx * 4;
            if idx + 2 < frame.data.len() {
                let b = frame.data[idx] as u32;
                let g = frame.data[idx + 1] as u32;
                let r = frame.data[idx + 2] as u32;
                out[gy * GRID_W + gx] = ((r * 77 + g * 150 + b * 29) >> 8) as u8;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_gate_skips_identical_frames_and_bounds_changes() {
        let mut gate = FrameGate::new();
        let f1 = Bgra::black(512, 320);
        assert!(gate.evaluate(&f1).changed);

        let diff_same = gate.evaluate(&f1);
        assert!(!diff_same.changed);
        assert_eq!(diff_same.mad, 0.0);

        let mut f2 = Bgra::black(512, 320);
        for y in 80..120 {
            for x in 200..260 {
                let i = (y * 512 + x) * 4;
                f2.data[i] = 255;
                f2.data[i + 1] = 255;
                f2.data[i + 2] = 255;
                f2.data[i + 3] = 255;
            }
        }
        let diff_changed = gate.evaluate(&f2);
        assert!(diff_changed.changed);
        let rect = diff_changed.changed_rect.expect("changed rect");
        assert!(rect[0] >= 190 && rect[0] <= 210);
        assert!(rect[1] >= 70 && rect[1] <= 90);
    }

    #[test]
    fn downscale_and_bgr24_preserve_geometry() {
        let img = Bgra::black(1920, 1080);
        let small = downscale(img, 960);
        assert_eq!(small.width, 960);
        assert_eq!(small.height, 540);
        let (stride, bgr) = to_bgr24(&small);
        assert_eq!(stride, 960 * 3);
        assert_eq!(bgr.len(), 960 * 540 * 3);
    }
}
