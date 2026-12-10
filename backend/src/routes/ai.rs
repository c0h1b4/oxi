use std::sync::Arc;
use std::time::Duration;

use axum::extract::Extension;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::config::AppConfig;
use crate::error::AppError;

/// Maximum number of characters of the original email sent to the model.
const MAX_ORIGINAL_CHARS: usize = 8000;

/// Timeout for the AI API call.
const AI_TIMEOUT: Duration = Duration::from_secs(120);

/// The reply styles offered by the assistant, in order.
const STYLES: [(&str, &str); 3] = [
    ("Concis", "1-2 propoziții scurte, la esență"),
    (
        "Standard",
        "2-4 propoziții, politicoase și clare, care confirm sau răspund punctual",
    ),
    (
        "Detaliat",
        "4-7 propoziții, mai elaborate, care reiau detalii concrete din email (subiect, context)",
    ),
];

/// Maps a language code to the instruction telling the model which language to
/// write the reply in. `"auto"` (or any unknown value) means "same as email".
fn language_instruction(language: &str) -> &'static str {
    match language.trim() {
        "en" => "Scrie răspunsul exclusiv în limba engleză.",
        "ro" => "Scrie răspunsul exclusiv în limba română.",
        "zh" => "Scrie răspunsul exclusiv în limba chineză (simplă).",
        "fr" => "Scrie răspunsul exclusiv în limba franceză.",
        "de" => "Scrie răspunsul exclusiv în limba germană.",
        "es" => "Scrie răspunsul exclusiv în limba spaniolă.",
        "it" => "Scrie răspunsul exclusiv în limba italiană.",
        _ => "Scrie răspunsul în aceeași limbă ca emailul primit.",
    }
}

/// Builds the system prompt for the given target language.
fn build_system_prompt(language: &str) -> String {
    // Kept in a variable so its braces aren't treated as format! placeholders.
    let json_example = r#"{"replies": ["text 1", "text 2", "text 3"]}"#;
    format!(
        "Redactezi răspunsuri la emailuri în numele utilizatorului. {} \
Tonul este firesc, politicos și concis. \
Formatul: începe cu o formulă de adresare (salutul) scrisă pe rândul întâi, singură; apoi lasă un rând gol și abia apoi scrie corpul mesajului. \
Nu inventa fapte, sume, date sau angajamente care nu apar în email. \
Nu include subiectul, citarea mesajului original sau explicații și nu folosi markdown. \
Răspunde EXCLUSIV cu un obiect JSON valid de forma {}, cu exact câte variante sunt cerute, în ordinea cerută. \
Fiecare variantă este un element SEPARET al array-ului replies; nu le concatena și nu le îngloba într-un singur element sau rând.",
        language_instruction(language),
        json_example
    )
}

#[derive(Debug, Deserialize)]
pub struct ReplySuggestionsRequest {
    /// Plain-text content of the email being replied to.
    pub original_text: String,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub sender: String,
    /// Optional user guidance for the reply (e.g. "acceptă propunerea").
    #[serde(default)]
    pub instruction: Option<String>,
    /// Target language code: "auto", "en", "ro", "zh", "fr", "de", "es", "it".
    /// Defaults to "auto" (same language as the email).
    #[serde(default)]
    pub language: Option<String>,
    /// Full name of the account holder. When provided, it is appended as a
    /// separate last line to every generated reply variant.
    #[serde(default)]
    pub sender_name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Suggestion {
    pub label: String,
    pub text: String,
}

#[derive(Debug, Serialize)]
pub struct ReplySuggestionsResponse {
    pub suggestions: Vec<Suggestion>,
}

/// Handler for `POST /api/ai/reply-suggestions`.
///
/// Calls an OpenAI-compatible chat-completions endpoint (configured via the
/// `AI_API_URL`, `AI_API_KEY` and `AI_MODEL` environment variables) and returns
/// several reply variants for the email being replied to.
pub async fn reply_suggestions_handler(
    Extension(config): Extension<Arc<AppConfig>>,
    Json(req): Json<ReplySuggestionsRequest>,
) -> Result<Json<ReplySuggestionsResponse>, AppError> {
    let api_url = config
        .ai_api_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::ServiceUnavailable("Asistentul AI nu este configurat".to_string())
        })?;
    let model = config
        .ai_model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::ServiceUnavailable("Asistentul AI nu este configurat".to_string())
        })?;

    let original = req.original_text.trim();
    if original.is_empty() {
        return Err(AppError::BadRequest(
            "Conținutul emailului căruia îi se răspunde este necesar".to_string(),
        ));
    }
    let original: String = original.chars().take(MAX_ORIGINAL_CHARS).collect();

    let user_prompt = build_user_prompt(
        &req.sender,
        &req.subject,
        &original,
        req.instruction.as_deref(),
    );

    let body = serde_json::json!({
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": build_system_prompt(req.language.as_deref().unwrap_or("auto")),
            },
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.5,
        "stream": false,
        "max_tokens": 2048,
        // Disable chain-of-thought so thinking models (e.g. Qwen3 on Ollama)
        // return the reply quickly instead of burning the token budget on
        // internal reasoning. Endpoints that don't know this field ignore it.
        "reasoning_effort": "none",
    });

    let client = reqwest::Client::builder()
        .timeout(AI_TIMEOUT)
        .build()
        .map_err(|e| AppError::InternalError(format!("Failed to build HTTP client: {e}")))?;

    let mut request = client
        .post(format!("{}/chat/completions", api_url.trim_end_matches('/')))
        .json(&body);
    if let Some(key) = config
        .ai_api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        request = request.bearer_auth(key);
    }

    let response = request
        .send()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("AI request failed: {e}")))?;

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        tracing::warn!(error = %text, status = %status, "AI API returned an error");
        return Err(AppError::ServiceUnavailable(format!(
            "AI API a returnat o eroare ({status})"
        )));
    }

    let data: serde_json::Value = response
        .json()
        .await
        .map_err(|e| AppError::InternalError(format!("Invalid AI response: {e}")))?;

    let content = data
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let mut replies = parse_replies(&strip_thinking(content), STYLES.len());
    if replies.is_empty() {
        return Err(AppError::ServiceUnavailable(
            "Modelul nu a returnat niciun răspuns".to_string(),
        ));
    }

    // Append the account holder's name as a separate last line to each variant.
    if let Some(name) = req
        .sender_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        for reply in replies.iter_mut() {
            *reply = format!("{}\n\n{}", reply.trim_end(), name);
        }
    }

    let suggestions = replies
        .into_iter()
        .enumerate()
        .map(|(i, text)| Suggestion {
            label: STYLES
                .get(i)
                .map(|(label, _)| label.to_string())
                .unwrap_or_else(|| "Variantă".to_string()),
            text,
        })
        .collect();

    Ok(Json(ReplySuggestionsResponse { suggestions }))
}

/// Builds the user prompt describing the email and the requested variants.
fn build_user_prompt(
    sender: &str,
    subject: &str,
    original: &str,
    instruction: Option<&str>,
) -> String {
    let styles: String = STYLES
        .iter()
        .enumerate()
        .map(|(i, (label, desc))| format!("{}. {label}: {desc}", i + 1))
        .collect::<Vec<_>>()
        .join("\n");

    let mut prompt = format!(
        "Email primit de la: {}\nSubiect: {}\n\nConținut:\n{}\n\nScrie {} variante de răspuns:\n{}",
        if sender.trim().is_empty() {
            "necunoscut"
        } else {
            sender.trim()
        },
        if subject.trim().is_empty() {
            "(fără subiect)"
        } else {
            subject.trim()
        },
        original,
        STYLES.len(),
        styles,
    );

    if let Some(instr) = instruction.map(str::trim).filter(|s| !s.is_empty()) {
        let instr: String = instr.chars().take(1000).collect();
        prompt.push_str(&format!(
            "\n\nIndicații ale utilizatorului pentru răspuns: {instr}"
        ));
    }

    prompt
}

/// Extracts trimmed, non-empty strings from a JSON value that is an array of strings.
fn extract_string_array(value: &serde_json::Value) -> Vec<String> {
    value
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Finds the first JSON object in `raw` and returns the string array stored under
/// its `replies` key, or under the first key that holds a string array.
fn json_object_replies(raw: &str) -> Vec<String> {
    let (Some(start), Some(end)) = (raw.find('{'), raw.rfind('}')) else {
        return vec![];
    };
    if end <= start {
        return vec![];
    }
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw[start..=end]) else {
        return vec![];
    };
    if let Some(arr) = parsed.get("replies").map(extract_string_array) {
        if !arr.is_empty() {
            return arr;
        }
    }
    parsed
        .as_object()
        .and_then(|obj| {
            obj.values().find_map(|v| {
                let arr = extract_string_array(v);
                if arr.is_empty() {
                    None
                } else {
                    Some(arr)
                }
            })
        })
        .unwrap_or_default()
}

/// Parses `raw` as a top-level JSON array of strings, if possible.
fn json_top_level_array(raw: &str) -> Vec<String> {
    let (Some(start), Some(end)) = (raw.find('['), raw.rfind(']')) else {
        return vec![];
    };
    if end <= start {
        return vec![];
    }
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw[start..=end]) else {
        return vec![];
    };
    extract_string_array(&parsed)
}

/// Splits text on one-or-more blank lines, trimming and dropping empty parts.
fn split_on_blank_lines(text: &str) -> Vec<String> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"\n[ \t]*\n").expect("valid blank-line regex")
    });
    re.split(text)
        .map(|part| part.trim().to_string())
        .filter(|part| !part.is_empty())
        .collect()
}

/// Parses the model output into a list of reply variants.
///
/// The model is asked for a JSON object `{"replies": [...]}`, but models
/// occasionally deviate: they may return a top-level array, plain text, or merge
/// all variants into a single string. We try, in order:
/// 1. a JSON object with a `replies` (or any string-array) field;
/// 2. a top-level JSON array of strings;
/// 3. splitting on blank lines to recover merged variants;
/// 4. finally, the whole text as a single reply.
/// Whichever yields at least `count` variants wins.
fn parse_replies(raw: &str, count: usize) -> Vec<String> {
    let mut candidates = json_object_replies(raw);
    if candidates.is_empty() {
        candidates = json_top_level_array(raw);
    }

    // Already enough distinct variants? Use them.
    if candidates.len() >= count {
        return candidates.into_iter().take(count).collect();
    }

    // Otherwise the model likely merged the variants; try to split them back out.
    let source: Vec<String> = if candidates.is_empty() {
        vec![raw.trim().to_string()]
    } else {
        candidates
    };
    let mut recovered: Vec<String> = Vec::new();
    for chunk in source {
        if chunk.trim().is_empty() {
            continue;
        }
        let parts = split_on_blank_lines(&chunk);
        if parts.len() > 1 {
            recovered.extend(parts);
        } else {
            recovered.push(chunk.trim().to_string());
        }
    }

    recovered
}

/// Strips `` … `` thinking blocks that some models emit.
fn strip_thinking(text: &str) -> String {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"(?s)<think>.*?</think>").expect("valid thinking regex")
    });
    re.replace_all(text, "").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_replies_extracts_json_array() {
        let raw = r#"Sure! {"replies": ["Variantă unu", "Variantă doi", "Variantă trei"]} Gata."#;
        let replies = parse_replies(raw, 3);
        assert_eq!(replies.len(), 3);
        assert_eq!(replies[0], "Variantă unu");
        assert_eq!(replies[2], "Variantă trei");
    }

    #[test]
    fn parse_replies_limits_to_count() {
        let raw = r#"{"replies": ["a", "b", "c", "d"]}"#;
        let replies = parse_replies(raw, 3);
        assert_eq!(replies.len(), 3);
    }

    #[test]
    fn parse_replies_falls_back_to_plain_text() {
        let raw = "Doar un singur răspuns text.";
        let replies = parse_replies(raw, 3);
        assert_eq!(replies, vec!["Doar un singur răspuns text."]);
    }

    #[test]
    fn parse_replies_returns_empty_for_blank() {
        assert!(parse_replies("   ", 3).is_empty());
    }

    #[test]
    fn parse_replies_handles_top_level_array() {
        let raw = r#"["Varianta unu", "Varianta doi", "Varianta trei"]"#;
        let replies = parse_replies(raw, 3);
        assert_eq!(replies.len(), 3);
        assert_eq!(replies[0], "Varianta unu");
    }

    #[test]
    fn parse_replies_splits_merged_variants_on_blank_lines() {
        // The model collapsed everything into a single JSON element; recover it.
        let raw = r#"{"replies": ["Varianta unu.\n\nVarianta doi.\n\nVarianta trei."]}"#;
        let replies = parse_replies(raw, 3);
        assert_eq!(replies.len(), 3);
        assert_eq!(replies[0], "Varianta unu.");
        assert_eq!(replies[2], "Varianta trei.");
    }

    #[test]
    fn parse_replies_splits_plain_text_on_blank_lines() {
        let raw = "Varianta unu.\n\nVarianta doi.\n\nVarianta trei.";
        let replies = parse_replies(raw, 3);
        assert_eq!(replies.len(), 3);
        assert_eq!(replies[1], "Varianta doi.");
    }

    #[test]
    fn strip_thinking_removes_blocks() {
        let raw = "<think>gândesc...</think>Răspuns final.";
        assert_eq!(strip_thinking(raw), "Răspuns final.");
    }

    #[test]
    fn build_user_prompt_includes_sender_subject_and_styles() {
        let prompt = build_user_prompt("ana@example.com", "Ședință", "Text email.", None);
        assert!(prompt.contains("ana@example.com"));
        assert!(prompt.contains("Ședință"));
        assert!(prompt.contains("Text email."));
        assert!(prompt.contains("Concis"));
        assert!(prompt.contains("Detaliat"));
    }

    #[test]
    fn build_system_prompt_sets_language_and_greeting_format() {
        // A specific language is injected into the prompt.
        let en = build_system_prompt("en");
        assert!(en.contains("engleză"));
        // The greeting-on-its-own-line format is requested.
        assert!(en.contains("rândul întâi, singură"));
        // "auto" (and unknown codes) fall back to "same language as the email".
        let auto = build_system_prompt("auto");
        assert!(auto.contains("aceeași limbă ca emailul primit"));
        assert!(!auto.contains("engleză"));
    }

    /// Starts a minimal mock OpenAI-compatible server that returns a fixed
    /// chat-completions response wrapping `replies`. Returns the base URL.
    fn spawn_mock_ai_server(replies: &[&str]) -> String {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let port = listener.local_addr().expect("local addr").port();

        let replies_json: Vec<serde_json::Value> = replies
            .iter()
            .map(|r| serde_json::Value::String(r.to_string()))
            .collect();
        let content = serde_json::json!({ "replies": replies_json }).to_string();
        let chat_response = serde_json::json!({
            "choices": [ { "message": { "role": "assistant", "content": content } } ]
        })
        .to_string();

        std::thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut buf: Vec<u8> = Vec::new();
            let mut chunk = [0u8; 4096];

            // Read until the end of the request headers.
            let header_end = loop {
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    break pos + 4;
                }
                match stream.read(&mut chunk) {
                    Ok(0) | Err(_) => return,
                    Ok(n) => buf.extend_from_slice(&chunk[..n]),
                }
            };

            // Parse Content-Length and make sure the whole body is buffered.
            let headers = String::from_utf8_lossy(&buf[..header_end]).to_string();
            let content_length = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    if name.trim().eq_ignore_ascii_case("content-length") {
                        value.trim().parse::<usize>().ok()
                    } else {
                        None
                    }
                })
                .unwrap_or(0);
            while buf.len() < header_end + content_length {
                match stream.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => buf.extend_from_slice(&chunk[..n]),
                }
            }

            // Reply with the canned chat-completions payload.
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                chat_response.len(),
                chat_response
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        });

        format!("http://127.0.0.1:{port}/v1")
    }

    #[tokio::test]
    async fn handler_calls_ai_and_returns_suggestions() {
        let api_url = spawn_mock_ai_server(&["Răspuns unu", "Răspuns doi", "Răspuns trei"]);
        let config = Arc::new(AppConfig {
            host: "127.0.0.1".to_string(),
            port: 3100,
            imap_host: None,
            imap_port: 993,
            smtp_host: None,
            smtp_port: 587,
            tls_enabled: true,
            data_dir: "/tmp/oxi-test".to_string(),
            session_timeout_hours: 24,
            static_dir: "/tmp/oxi-test-static".to_string(),
            environment: "development".to_string(),
            base_path: None,
            serve_static: true,
            cors_origin: None,
            trusted_proxies: None,
            ai_api_url: Some(api_url),
            ai_api_key: None,
            ai_model: Some("test-model".to_string()),
        });

        let req = ReplySuggestionsRequest {
            original_text: "Te rog confirmă primirea documentului.".to_string(),
            subject: "Document".to_string(),
            sender: "ana@example.com".to_string(),
            instruction: None,
            language: None,
            sender_name: Some("Ioan Pop".to_string()),
        };

        let result = reply_suggestions_handler(Extension(config), Json(req)).await;
        let response = result.expect("handler should succeed against the mock server");
        let suggestions = &response.0.suggestions;

        assert_eq!(suggestions.len(), 3);
        assert_eq!(suggestions[0].label, "Concis");
        // The account holder's name is appended as a separate last line.
        assert_eq!(suggestions[0].text, "Răspuns unu\n\nIoan Pop");
        assert_eq!(suggestions[1].label, "Standard");
        assert_eq!(suggestions[1].text, "Răspuns doi\n\nIoan Pop");
        assert_eq!(suggestions[2].label, "Detaliat");
        assert_eq!(suggestions[2].text, "Răspuns trei\n\nIoan Pop");
    }
}