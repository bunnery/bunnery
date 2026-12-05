import { ApiProperty } from "@nestjs/swagger";

/** What a caller sends to add a book. */
export class CreateBookDto {
  @ApiProperty({ example: "Dune" })
  title!: string;

  @ApiProperty({ example: 1965 })
  year!: number;
}
