//! Bounded text/image envelope accepted by the two SDK bridges. No execution semantics.
use serde_json::Value;

pub(crate) fn validate_prompt(value: &Value) -> Result<(), String> {
    validate_envelope(value, false)
}

pub(crate) fn validate_skill_prompt(value: &Value) -> Result<(), String> {
    validate_envelope(value, true)
}

fn validate_envelope(value: &Value, skill: bool) -> Result<(), String> {
    let text = value["text"].as_str().ok_or("Invalid prompt")?;
    if text.chars().count() > 1_000_000
        || serde_json::to_vec(value)
            .map_err(|error| error.to_string())?
            .len()
            > 13 * 1024 * 1024
    {
        return Err("prompt exceeds the size limit".into());
    }
    let mut count = 0;
    let mut total = 0;
    if let Some(images) = value.get("images") {
        let images = images.as_array().ok_or("Invalid image attachments")?;
        count = images.len();
        if count > 8 {
            return Err("Too many image attachments".into());
        }
        for image in images {
            let data = image["data"].as_str().ok_or("Invalid image data")?;
            let unpadded = data.trim_end_matches('=');
            let padding = data.len() - unpadded.len();
            if image["type"].as_str() != Some("image")
                || !matches!(
                    image["mimeType"].as_str(),
                    Some("image/png" | "image/jpeg" | "image/webp" | "image/gif")
                )
                || unpadded.is_empty()
                || data.len() % 4 != 0
                || padding > 2
                || data.len() > (4 * 1024 * 1024_usize).div_ceil(3) * 4
                || !unpadded
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/')
            {
                return Err("Invalid image attachment".into());
            }
            let bytes = data.len() / 4 * 3 - padding;
            total += bytes;
            if bytes > 4 * 1024 * 1024 || total > 8 * 1024 * 1024 {
                return Err("image attachments exceed the size limit".into());
            }
        }
    }
    if text.trim().is_empty() && count == 0
        || !skill && count > 0 && text.trim_start().starts_with('/')
    {
        return Err("Images require a message, not a slash command".into());
    }
    Ok(())
}
