import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiCreatedResponse } from "@nestjs/swagger";
import { CreateBookDto } from "./books.dto";

@Controller("books")
export class BooksController {
  private readonly books: CreateBookDto[] = [];

  @Get()
  list(): CreateBookDto[] {
    return this.books;
  }

  @Post()
  @ApiCreatedResponse({ type: CreateBookDto })
  add(@Body() book: CreateBookDto): CreateBookDto {
    this.books.push(book);
    return book;
  }
}
