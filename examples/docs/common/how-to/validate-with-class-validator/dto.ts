import { Type } from "class-transformer";
import {
  ArrayNotEmpty,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export class AddressDto {
  @IsString()
  @Length(1, 80)
  street!: string;

  @Matches(/^\d{5}$/, { message: "Send a five-digit postcode" })
  postcode!: string;
}

export class CreateOrderDto {
  @ArrayNotEmpty({ message: "Order at least one loaf" })
  @IsString({ each: true })
  loaves!: string[];

  // A class inside a class: checked field by field too.
  @ValidateNested()
  @Type(() => AddressDto)
  address!: AddressDto;

  @IsOptional()
  @Length(1, 200)
  note?: string;
}

// Query values arrive as text; page becomes a number.
export class ListQuery {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  page: number = 1;
}
