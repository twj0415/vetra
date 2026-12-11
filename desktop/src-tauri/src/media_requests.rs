use tauri::{Url, webview::PlatformWebview};
use vetra_desktop::{Status, Supervisor};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::*, WebResourceRequestedEventHandler, take_pwstr,
};
use windows_core::{HSTRING, Interface, PWSTR};

const MEDIA_FILTER: &str = "http://127.0.0.1:*/api/resources/*/playback-stream*";

pub(crate) fn register(view: PlatformWebview, backend: Supervisor) -> windows_core::Result<()> {
    // Only document media requests need headers. Fetch, navigation and workers retain
    // their own boundaries; media bytes go directly from Go to WebView2.
    unsafe {
        let core = view.controller().CoreWebView2()?;
        let filter = core.cast::<ICoreWebView2_22>()?;
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
                args.ResourceContext(&mut context)?;
                if context != COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA {
                    return Ok(());
                }
                let Status::Ready(ready) = backend.status() else {
                    return Ok(());
                };
                let request = args.Request()?;
                let mut uri = PWSTR::null();
                request.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                let mut method = PWSTR::null();
                request.Method(&mut method)?;
                if allows_media(ready.base_url(), &uri, &take_pwstr(method)) {
                    request.Headers()?.SetHeader(
                        &HSTRING::from("X-Desktop-Token"),
                        &HSTRING::from(ready.launch_token()),
                    )?;
                }
                Ok(())
            })),
            &mut 0,
        )?;
        filter.AddWebResourceRequestedFilterWithRequestSourceKinds(
            &HSTRING::from(MEDIA_FILTER),
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA,
            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_DOCUMENT,
        )
    }
}

fn allows_media(base: &str, uri: &str, method: &str) -> bool {
    if !matches!(method, "GET" | "HEAD") {
        return false;
    }
    let Some(tail) = uri
        .strip_prefix(base)
        .and_then(|p| p.strip_prefix("/resources/"))
    else {
        return false;
    };
    let Some((id, resource)) = tail.split_once('/') else {
        return false;
    };
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        && matches!(
            resource,
            "playback-stream" | "playback-stream?variant=playback"
        )
        && Url::parse(uri).is_ok_and(|url| url.as_str() == uri)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_current_owned_media_path() {
        let base = "http://127.0.0.1:9010/api";
        let resource = format!("{base}/resources/id-1/playback-stream");
        assert!(allows_media(base, &resource, "GET"));
        assert!(allows_media(
            base,
            &format!("{resource}?variant=playback"),
            "HEAD"
        ));
        assert!(!allows_media(base, &resource, "POST"));
        for denied in [
            resource.replace(":9010", ":9020"),
            resource.replace("/api/", "/api2/"),
            resource.replace("id-1", "%2e%2e"),
            resource.replace("id-1", "a%2fb"),
            resource.replace("playback-stream", "file"),
            format!("{resource}?direct=1"),
        ] {
            assert!(!allows_media(base, &denied, "GET"), "{denied}");
        }
    }
}
