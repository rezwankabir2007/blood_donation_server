const IMGBB_ENDPOINT = "https://api.imgbb.com/1/upload";

export function createImgBBUploader({ apiKey, fetchImpl = fetch }) {
  return async function uploadImage(buffer, mimeType) {
    if (!apiKey) throw new Error("Image upload is not configured.");

    const form = new FormData();
    form.append("image", new Blob([buffer], { type: mimeType }), "profile-image");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const endpoint = new URL(IMGBB_ENDPOINT);
      endpoint.searchParams.set("key", apiKey);
      const response = await fetchImpl(endpoint, {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Image provider request failed.");

      const payload = await response.json();
      const imageUrl = payload?.data?.url;
      if (!payload?.success || typeof imageUrl !== "string") {
        throw new Error("Image provider returned no image URL.");
      }
      const parsedUrl = new URL(imageUrl);
      if (parsedUrl.protocol !== "https:") throw new Error("Image provider returned an invalid URL.");
      return parsedUrl.toString();
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      if (error?.message?.startsWith("Image provider")) throw error;
      throw new Error("Image provider request failed.");
    } finally {
      clearTimeout(timeout);
    }
  };
}
