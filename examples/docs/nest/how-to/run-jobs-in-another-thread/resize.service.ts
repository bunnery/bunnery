import { Injectable } from "@nestjs/common";
import { SizesService } from "./sizes.service";

@Injectable()
export class ResizeService {
  constructor(private readonly sizes: SizesService) {}

  /** Slow work in a real app: here, only the file names. */
  resize(photo: string) {
    const name = photo.replace(/\.jpg$/, "");
    return this.sizes.widths.map((w) => `${name}-${w}.jpg`);
  }
}
