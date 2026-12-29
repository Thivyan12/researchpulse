const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

async function request(path, options = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        },
        ...options
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.success === false) {
        const message =
            data.message || data.error || `Request failed with status ${response.status}`;
        const err = new Error(message);
        err.data = data;
        err.status = response.status;
        throw err;
    }

    return data;
}

export const api = {
    getDashboard: () => request("/api/dashboard"),

    getResources: () => request("/api/resources"),

    createResource: (payload) =>
        request("/api/resources", {
            method: "POST",
            body: JSON.stringify(payload)
        }),

    updateResource: (resourceId, payload) =>
        request(`/api/resources/${resourceId}`, {
            method: "PATCH",
            body: JSON.stringify(payload)
        }),

    deleteResource: (resourceId) =>
        request(`/api/resources/${resourceId}`, {
            method: "DELETE"
        }),

    getResourceAnalytics: (resourceId) =>
        request(`/api/resources/${resourceId}/analytics`),

    getNewsletters: ({ processed = "all", resourceId = "all", search = "" } = {}) => {
        const params = new URLSearchParams();
        if (processed) params.set("processed", processed);
        if (resourceId && resourceId !== "all") params.set("resourceId", String(resourceId));
        if (search.trim()) params.set("search", search.trim());
        const query = params.toString();
        return request(`/api/newsletters${query ? `?${query}` : ""}`);
    },

    getNewsletterDetail: (messageId) =>
        request(`/api/newsletters/${encodeURIComponent(messageId)}`),

    getLabels: (search = "") => {
        const params = new URLSearchParams();
        if (search.trim()) params.set("search", search.trim());
        const query = params.toString();
        return request(`/api/labels${query ? `?${query}` : ""}`);
    },

    processNewsletters: (payload = {}) =>
        request("/pipeline/process", {
            method: "POST",
            body: JSON.stringify(payload)
        }),

    startPipelineQueue: (payload = {}) =>
        request("/pipeline/start", {
            method: "POST",
            body: JSON.stringify(payload)
        }),

    getPipelineStatus: () => request("/pipeline/status"),

    stopPipelineQueue: () =>
        request("/pipeline/stop", {
            method: "POST"
        }),

    resetStuckNewsletters: () =>
        request("/pipeline/reset-stuck", {
            method: "POST"
        }),

    fetchNewsletters: (payload = {}) =>
        request("/emails/fetch", {
            method: "POST",
            body: JSON.stringify(payload)
        }),

    syncGmailEmails: () => request("/emails")
};
