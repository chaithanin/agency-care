import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import {
  ProductService,
  CreateProductDto,
  UpdateProductDto,
} from './product.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('products')
export class ProductController {
  constructor(private service: ProductService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Roles('admin', 'closer')
  @Post()
  create(@Body() dto: CreateProductDto, @CurrentUser() user?: RequestUser) {
    return this.service.create(dto, user?.id);
  }

  @Roles('admin', 'closer')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateProductDto, @CurrentUser() user?: RequestUser) {
    return this.service.update(id, dto, user?.id);
  }

  @Roles('admin', 'closer')
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.service.remove(id, user?.id);
  }
}
