import axios from "axios";
import dns from "dns";
import http from "http";
import https from "https";
import net from "net";
import {ValidationError} from "../errors/DomainError";
import {FileSignature} from "./FileSignature";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function isPublicIPv4(address: string): boolean {
    if (net.isIP(address) !== 4) return false;
    const [a, b, c] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113));
}

// Restrict the address used by the socket itself, not just an earlier DNS lookup.
const lookup: net.LookupFunction = (hostname, options, callback) => {
    dns.lookup(hostname, {family: 4, all: true}, (error, addresses) => {
        if (error) return callback(error, "", 4);
        if (!addresses.length || addresses.some(({address}) => !isPublicIPv4(address))) {
            return callback(new Error("Private or local image hosts are not allowed"), "", 4);
        }
        if (options.all) return callback(null, addresses);
        return callback(null, addresses[0].address, 4);
    });
};

const httpAgent = new http.Agent({lookup});
const httpsAgent = new https.Agent({lookup});

function parseUrl(value: string): URL {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new ValidationError("Enter a valid image URL");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new ValidationError("Image URL must be HTTP or HTTPS without credentials");
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(hostname) && !isPublicIPv4(hostname)) {
        throw new ValidationError("Private or local image hosts are not allowed");
    }
    return url;
}

/** Downloads a public PNG or JPEG as a data URI, validating every redirect. */
export async function downloadCoverImage(input: unknown): Promise<string> {
    if (typeof input !== "string" || !input.trim()) {
        throw new ValidationError("Enter a valid image URL");
    }
    let url = parseUrl(input.trim());
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
        let response;
        try {
            response = await axios.get<ArrayBuffer>(url.href, {
                responseType: "arraybuffer",
                timeout: 10000,
                maxContentLength: MAX_IMAGE_BYTES,
                maxRedirects: 0,
                proxy: false,
                httpAgent,
                httpsAgent,
                validateStatus: () => true,
            });
        } catch {
            throw new ValidationError("Could not download the image (maximum size 4 MB)");
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.location;
            if (!location || redirects === MAX_REDIRECTS) {
                throw new ValidationError("Invalid or excessive image redirects");
            }
            try {
                url = parseUrl(new URL(location, url).href);
            } catch {
                throw new ValidationError("Invalid image redirect");
            }
            continue;
        }
        if (response.status !== 200) throw new ValidationError("Could not download the image");
        const bytes = Buffer.from(response.data);
        if (bytes.length > MAX_IMAGE_BYTES) throw new ValidationError("Image exceeds 4 MB");
        const mime = FileSignature.imageMime(bytes);
        if (!mime) throw new ValidationError("Image must be a PNG or JPEG");
        return `data:${mime};base64,${bytes.toString("base64")}`;
    }
    throw new ValidationError("Invalid or excessive image redirects");
}
