use webview2_com::{
    CoTaskMemPWSTR,
    Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString,
};
use windows_core::{PCWSTR, PWSTR};

/// Ask the same WebView2 loader used by the host; registry entries can outlive the runtime.
pub(crate) fn available() -> bool {
    let mut version = PWSTR::null();
    // The loader allocates version with CoTaskMemAlloc; the guard owns it on every result.
    let result = unsafe {
        GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version)
    };
    let version = CoTaskMemPWSTR::from(version);
    result.is_ok() && !version.to_string().trim().is_empty()
}
