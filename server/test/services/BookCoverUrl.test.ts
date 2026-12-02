import axios from "axios";
import {Pool} from "pg";
import {BookRepository} from "../../src/repositories/BookRepository";
import {BookService} from "../../src/services/BookService";

jest.mock("axios");
jest.mock("../../src/admin/services/QuotaService", () => ({QuotaService: {}}));
const get = jest.mocked(axios.get);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

afterEach(() => {
    jest.restoreAllMocks();
    get.mockReset();
});

it("stores the downloaded image in the requested vault", async () => {
    jest.spyOn(BookRepository.prototype, "exists").mockResolvedValue(true);
    const update = jest.spyOn(BookRepository.prototype, "updateImageUrl").mockResolvedValue(1);
    get.mockResolvedValueOnce({status: 200, data: png, headers: {}});
    const service = new BookService({} as Pool);
    const image = await service.updateBookImageFromUrl(12, 3, "https://images.example.com/cover");
    expect(image).toBe(`data:image/png;base64,${png.toString("base64")}`);
    expect(update).toHaveBeenCalledWith(12, 3, image);
});

it("does not fetch or update a book outside the vault", async () => {
    jest.spyOn(BookRepository.prototype, "exists").mockResolvedValue(false);
    const update = jest.spyOn(BookRepository.prototype, "updateImageUrl");
    const service = new BookService({} as Pool);
    await expect(service.updateBookImageFromUrl(12, 3, "https://images.example.com/cover")).rejects.toThrow("Book not found");
    expect(get).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
});

it("leaves the old cover intact when the download fails", async () => {
    jest.spyOn(BookRepository.prototype, "exists").mockResolvedValue(true);
    const update = jest.spyOn(BookRepository.prototype, "updateImageUrl");
    get.mockResolvedValueOnce({status: 200, data: Buffer.from("not an image"), headers: {}});
    const service = new BookService({} as Pool);
    await expect(service.updateBookImageFromUrl(12, 3, "https://images.example.com/cover")).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
});
