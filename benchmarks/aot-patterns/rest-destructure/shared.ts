/** Upload options split into ours and the parser's, as multipart parsing does. */
export interface UploadOptions {
  inflate: boolean;
  detectFileType: boolean;
  limit: number;
  charset: string;
  preservePath: boolean;
}
export interface ParserOptions {
  limit: number;
  charset: string;
  preservePath: boolean;
}
export const OPTIONS: UploadOptions[] = [
  {
    inflate: false,
    detectFileType: true,
    limit: 1024,
    charset: "utf8",
    preservePath: false,
  },
  {
    inflate: true,
    detectFileType: false,
    limit: 2048,
    charset: "latin1",
    preservePath: true,
  },
];
export function parser(p: ParserOptions, i: number): number {
  return p.limit + p.charset.length + (p.preservePath ? 1 : 0) + i;
}
