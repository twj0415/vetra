import { apiClient, exposeDesktopApiBaseURL } from "@/services/api/request";

export function configureApiRuntime(baseURL: string, launchToken: string, uiBootstrapToken?: string) {
    exposeDesktopApiBaseURL(baseURL);
    apiClient.defaults.baseURL = baseURL;
    apiClient.defaults.headers.common["X-Desktop-Token"] = launchToken;
    if (uiBootstrapToken) apiClient.defaults.headers.common["X-vetra-UI-Bootstrap"] = uiBootstrapToken;
    else delete apiClient.defaults.headers.common["X-vetra-UI-Bootstrap"];
}
