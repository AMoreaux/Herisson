//! Colour, OpenGL normal and AO/roughness/metal layers. At most one
//! outstanding decode and one upload per frame. Retry each layer once,
//! then keep only the complete sets already uploaded.
use crate::ortho_gpu::{fetch_square, upload_mips};
use std::{cell::RefCell, rc::Rc};
use wgpu::*;

type Inbox = Rc<RefCell<Option<Result<Vec<u8>, ()>>>>;

pub(super) struct Library {
    pub texture: Texture,
    pub sampler: Sampler,
    controller: Option<web_sys::AbortController>,
    inbox: Inbox,
    layer: u32,
    waiting: bool,
    layer_failures: u8,
}
impl Drop for Library {
    fn drop(&mut self) {
        if let Some(c) = &self.controller {
            c.abort();
        }
    }
}
impl Library {
    pub fn new(device: &Device, enabled: bool) -> Self {
        let side = if enabled { 1024 } else { 1 };
        let texture = device.create_texture(&TextureDescriptor {
            label: Some("cinema materials"),
            size: Extent3d {
                width: side,
                height: side,
                depth_or_array_layers: 9,
            },
            mip_level_count: side.ilog2() + 1,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format: TextureFormat::Rgba8Unorm,
            usage: TextureUsages::COPY_DST | TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let sampler = device.create_sampler(&SamplerDescriptor {
            address_mode_u: AddressMode::Repeat,
            address_mode_v: AddressMode::Repeat,
            min_filter: FilterMode::Linear,
            mag_filter: FilterMode::Linear,
            mipmap_filter: MipmapFilterMode::Linear,
            anisotropy_clamp: 4,
            ..Default::default()
        });
        Self {
            texture,
            sampler,
            controller: None,
            inbox: Default::default(),
            layer: 0,
            waiting: false,
            layer_failures: 0,
        }
    }
    pub fn enabled(&self) -> bool {
        self.texture.width() > 1
    }
    pub fn update(&mut self, queue: &Queue) -> f32 {
        if let Some(result) = self.inbox.borrow_mut().take() {
            self.waiting = false;
            if let Ok(bytes) = result {
                upload_mips(&self.texture, queue, self.layer, bytes);
                self.layer += 1;
                self.layer_failures = 0;
            } else {
                self.layer_failures += 1;
            }
        }
        let level = 1. + (self.layer / 3) as f32;
        if self.layer_failures < 2 && !self.waiting && self.layer < 9 {
            let Ok(controller) = web_sys::AbortController::new() else {
                return level;
            };
            let signal = controller.signal();
            self.controller = Some(controller);
            let inbox = self.inbox.clone();
            let i = self.layer as usize;
            let name = ["grit", "floor", "stone"][i / 3];
            let kind = ["color", "normal", "arm"][i % 3];
            self.waiting = true;
            wasm_bindgen_futures::spawn_local(async move {
                let url = crate::asset_url(&format!("assets/cinema/{name}-{kind}.jpg"));
                let pixels = fetch_square(&url, &signal, 1024).await.map_err(|_| ());
                *inbox.borrow_mut() = Some(pixels);
            });
        }
        level
    }
}
