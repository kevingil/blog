//! Web and preview renditions of an uploaded image.
//!
//! The original upload is stored untouched. Beside it the storage service
//! writes a `web` rendition (long edge 1600px, for article and page bodies)
//! and a `preview` rendition (long edge 480px, for grids and rows). Opaque
//! images are re-encoded as JPEG; images with transparency stay PNG so logos
//! and screenshots keep their alpha. Animated GIFs and SVGs are left alone.
//!
//! Decoding happens once per upload: the same pixels produce the blurhash,
//! both renditions, and the original dimensions.

use image::{
    DynamicImage, GenericImageView, ImageEncoder,
    codecs::{jpeg::JpegEncoder, png::PngEncoder},
    imageops::FilterType,
};

use super::types::VariantKind;

/// JPEG quality for renditions. High enough that text in screenshots stays
/// legible; low enough to cut a phone photo to a few hundred kilobytes.
const JPEG_QUALITY: u8 = 82;

/// A rendition is skipped when the original is already this small and needs no
/// resize: re-encoding it would only cost quality.
const SMALL_ENOUGH_BYTES: usize = 200 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodedVariant {
    pub kind: VariantKind,
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessedImage {
    pub blurhash: Option<String>,
    pub width: i32,
    pub height: i32,
    pub variants: Vec<EncodedVariant>,
}

/// Whether renditions should be made for this upload at all.
pub fn wants_variants(key: &str, content_type: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    if lower.ends_with(".gif") || lower.ends_with(".svg") {
        return false;
    }
    matches!(
        content_type,
        "image/jpeg" | "image/png" | "image/webp" | "image/bmp"
    ) || [".jpg", ".jpeg", ".png", ".webp", ".bmp"]
        .iter()
        .any(|extension| lower.ends_with(extension))
}

/// Decode once, then produce the blurhash and every rendition that is worth
/// keeping. Returns `None` when the bytes are not a decodable raster image.
///
/// CPU-bound: call from `spawn_blocking`.
pub fn process_image(bytes: &[u8], make_variants: bool) -> Option<ProcessedImage> {
    let image = image::load_from_memory(bytes).ok()?;
    let (width, height) = image.dimensions();
    let width_i = i32::try_from(width).ok()?;
    let height_i = i32::try_from(height).ok()?;
    if width == 0 || height == 0 {
        return None;
    }
    let mut variants = Vec::new();
    let smallest_image: DynamicImage = if make_variants {
        // Drop the full-resolution original as soon as we produce the first
        // downscaled rendition so large phone photos don't stay resident while
        // encoding preview renditions and blurhash.
        let mut current = image;
        let mut from_original = true;
        for kind in VariantKind::ALL {
            let needs_resize = width.max(height) > kind.max_edge();
            if !needs_resize && bytes.len() <= SMALL_ENOUGH_BYTES {
                continue;
            }
            let resized = if current.width().max(current.height()) > kind.max_edge() {
                if from_original {
                    // First step from the full original: `thumbnail` averages
                    // without the large float buffers a Lanczos pass needs.
                    current.thumbnail(kind.max_edge(), kind.max_edge())
                } else {
                    current.resize(kind.max_edge(), kind.max_edge(), FilterType::Lanczos3)
                }
            } else {
                current
            };
            if let Some(encoded) = encode(kind, &resized) {
                // A re-encode that is not smaller than the original is useless.
                if encoded.bytes.len() < bytes.len() {
                    variants.push(encoded);
                }
            }
            current = resized;
            from_original = false;
        }
        current
    } else {
        image
    };
    let blurhash = super::blurhash::blurhash_from_image(&smallest_image);
    Some(ProcessedImage {
        blurhash,
        width: width_i,
        height: height_i,
        variants,
    })
}

fn encode(kind: VariantKind, image: &DynamicImage) -> Option<EncodedVariant> {
    let (width, height) = image.dimensions();
    let mut bytes = Vec::new();
    let content_type = if has_transparency(image) {
        let rgba = image.to_rgba8();
        PngEncoder::new(&mut bytes)
            .write_image(
                rgba.as_raw(),
                width,
                height,
                image::ExtendedColorType::Rgba8,
            )
            .ok()?;
        "image/png"
    } else {
        let rgb = image.to_rgb8();
        JpegEncoder::new_with_quality(&mut bytes, JPEG_QUALITY)
            .write_image(rgb.as_raw(), width, height, image::ExtendedColorType::Rgb8)
            .ok()?;
        "image/jpeg"
    };
    Some(EncodedVariant {
        kind,
        bytes,
        content_type,
        width,
        height,
    })
}

fn has_transparency(image: &DynamicImage) -> bool {
    if !image.color().has_alpha() {
        return false;
    }
    image.to_rgba8().pixels().any(|pixel| pixel.0[3] < 255)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::ImageFormat;

    /// Noisy pixels, like a photo: PNG cannot shrink them, so a JPEG
    /// rendition is clearly smaller.
    fn png(width: u32, height: u32, alpha: u8) -> Vec<u8> {
        let mut seed: u32 = 0x9e37_79b9;
        let image = image::RgbaImage::from_fn(width, height, |_, _| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let [r, g, b, _] = seed.to_le_bytes();
            image::Rgba([r, g, b, alpha])
        });
        let mut bytes = Vec::new();
        DynamicImage::ImageRgba8(image)
            .write_to(&mut std::io::Cursor::new(&mut bytes), ImageFormat::Png)
            .unwrap();
        bytes
    }

    #[test]
    fn large_opaque_image_gets_jpeg_web_and_preview() {
        let processed = process_image(&png(2400, 1200, 255), true).unwrap();
        assert_eq!((processed.width, processed.height), (2400, 1200));
        assert!(processed.blurhash.is_some());
        let kinds: Vec<_> = processed.variants.iter().map(|v| v.kind).collect();
        assert_eq!(kinds, vec![VariantKind::Web, VariantKind::Preview]);
        let web = &processed.variants[0];
        assert_eq!((web.width, web.height), (1600, 800));
        assert_eq!(web.content_type, "image/jpeg");
        let preview = &processed.variants[1];
        assert_eq!((preview.width, preview.height), (480, 240));
    }

    #[test]
    fn transparent_image_stays_png() {
        let processed = process_image(&png(2000, 2000, 120), true).unwrap();
        assert!(
            processed
                .variants
                .iter()
                .all(|variant| variant.content_type == "image/png")
        );
    }

    #[test]
    fn small_image_keeps_only_the_original() {
        // Under the size threshold and within both edges: nothing to gain.
        let processed = process_image(&png(200, 150, 255), true).unwrap();
        assert!(processed.variants.is_empty());
        assert!(processed.blurhash.is_some());
    }

    #[test]
    fn gif_and_svg_get_no_variants() {
        assert!(!wants_variants("a/b.gif", "image/gif"));
        assert!(!wants_variants("a/b.svg", "image/svg+xml"));
        assert!(wants_variants("a/b.JPG", "application/octet-stream"));
        assert!(wants_variants("a/b", "image/png"));
    }

    #[test]
    fn variant_keys_live_under_the_hidden_prefix() {
        assert_eq!(
            VariantKind::Web.key_for("blog/cover.png"),
            ".variants/web/blog/cover.png"
        );
        assert_eq!(
            VariantKind::Preview.key_for("/x.jpg"),
            ".variants/preview/x.jpg"
        );
    }
}
