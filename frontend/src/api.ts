const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
export const API_BASE_URL = configuredApiUrl ? configuredApiUrl.replace(/\/$/, "") : "";

export function getApiUrl(path: string): string {
  if (!path.startsWith("/")) return `${API_BASE_URL}/${path}`;
  return `${API_BASE_URL}${path}`;
}

export function getWebSocketUrl(path: string): string {
  if (API_BASE_URL) {
    const apiUrl = new URL(API_BASE_URL);
    apiUrl.protocol = apiUrl.protocol === "https:" ? "wss:" : "ws:";
    apiUrl.pathname = `${apiUrl.pathname.replace(/\/$/, "")}${path}`;
    apiUrl.search = "";
    apiUrl.hash = "";
    return apiUrl.toString();
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = import.meta.env.DEV
    ? `${window.location.hostname}:8000`
    : window.location.host;
  return `${protocol}//${host}${path}`;
}
