/** Detects the real image type from the leading magic bytes (never trust the client-sent MIME type / name). */
export function detectImageExtension(bytes: Uint8Array): 'png' | 'jpg' | 'webp' | 'gif' | null {
    const startsWith = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
    if (bytes.length < 12) return null;
    if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
    if (startsWith([0xff, 0xd8, 0xff])) return 'jpg';
    if (startsWith([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'gif';
    // RIFF....WEBP
    if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
    return null;
}
