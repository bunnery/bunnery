import { Injectable } from "@nestjs/common";

/** The widths every photo is resized to. */
@Injectable()
export class SizesService {
  readonly widths = [320, 640, 1280];
}
