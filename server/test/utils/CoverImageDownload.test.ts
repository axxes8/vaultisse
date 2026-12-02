import axios from "axios";
import dns from "dns";
import {downloadCoverImage} from "../../src/utils/CoverImageDownload";

jest.mock("axios");
const get = jest.mocked(axios.get);

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

beforeEach(() => get.mockReset());

it("downloads and stores image bytes rather than the remote URL", async () => {
    get.mockResolvedValueOnce({status: 200, data: png, headers: {}});
    await expect(downloadCoverImage("https://images.example.com/cover")).resolves.toBe(
        `data:image/png;base64,${png.toString("base64")}`
    );
    expect(get).toHaveBeenCalledWith("https://images.example.com/cover", expect.objectContaining({
        maxRedirects: 0, proxy: false, maxContentLength: 4 * 1024 * 1024,
    }));
});

it("follows public redirects but rejects redirects to private hosts", async () => {
    get.mockResolvedValueOnce({status: 302, headers: {location: "/image.jpg"}});
    get.mockResolvedValueOnce({status: 200, data: Buffer.from([0xff, 0xd8, 0xff]), headers: {}});
    await expect(downloadCoverImage("https://images.example.com/cover")).resolves.toMatch(/^data:image\/jpeg;base64,/);
    expect(get).toHaveBeenLastCalledWith("https://images.example.com/image.jpg", expect.anything());

    get.mockReset();
    get.mockResolvedValueOnce({status: 302, headers: {location: "http://127.0.0.1/admin"}});
    await expect(downloadCoverImage("https://images.example.com/cover")).rejects.toThrow();
    expect(get).toHaveBeenCalledTimes(1);
});

it.each(["http://127.0.0.1/x", "http://[::1]/x", "file:///etc/passwd", "https://user:pass@example.com/x"])(
    "rejects unsafe URL %s before making a request", async (url) => {
        await expect(downloadCoverImage(url)).rejects.toThrow();
        expect(get).not.toHaveBeenCalled();
    }
);

it("checks DNS results at connection time, including mixed public and private answers", async () => {
    get.mockResolvedValueOnce({status: 200, data: png, headers: {}});
    await downloadCoverImage("https://images.example.com/cover");
    const config = get.mock.calls[0][1]!;
    const lookup = config.httpAgent.options.lookup;
    const dnsSpy = jest.spyOn(dns, "lookup").mockImplementation(((_host, _options, callback) => {
        callback(null, [{address: "8.8.8.8", family: 4}, {address: "10.0.0.1", family: 4}]);
    }) as typeof dns.lookup);
    try {
        await new Promise<void>((resolve, reject) => {
            lookup("images.example.com", {}, (error: Error | null) => {
                if (!error) reject(new Error("Private DNS address was accepted"));
                else resolve();
            });
        });
    } finally {
        dnsSpy.mockRestore();
    }
});

it("rejects unsuccessful, non-image, oversized, and failed downloads", async () => {
    for (const response of [
        {status: 404, data: png, headers: {}},
        {status: 200, data: Buffer.from("not an image"), headers: {}},
        {status: 200, data: Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]), headers: {}},
    ]) {
        get.mockResolvedValueOnce(response);
        await expect(downloadCoverImage("https://images.example.com/cover")).rejects.toThrow();
    }
    get.mockRejectedValueOnce(new Error("timeout"));
    await expect(downloadCoverImage("https://images.example.com/cover")).rejects.toThrow();
});
