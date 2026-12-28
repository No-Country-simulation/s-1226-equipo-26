import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Header,
  Body,
  HttpCode,
  Post,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';

import {
  CurrentUser,
} from '../decorators/current-user.decorator.js';

import {
  Roles,
} from '../decorators/roles.decorator.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import {
  readUuid,
} from '../models/core-validation.model.js';

import {
  parseDeliveryFilters,
  parseDeliveryCreate,
  parseDeliveryAssign,
  parseDeliveryPickup,
  validateDeliveryNotifyBody,

} from '../models/delivery.model.js';

import {
  DeliveriesService,
} from '../services/deliveries.service.js';

import {
  FileInterceptor,
} from '@nestjs/platform-express';

import {
  DELIVERY_FILE_MAX_BYTES,
  type DeliveryUpload,
} from '../services/delivery-storage.service.js';

@ApiTags('Deliveries')
@ApiBearerAuth()
@Controller('deliveries')
export class DeliveriesController {
  constructor(
    @Inject(DeliveriesService)
    private readonly deliveries: DeliveriesService,
  ) {}

  @Get()
  @Roles('admin', 'porter', 'resident')
  @ApiOperation({
    summary: 'Listar entregas autorizadas',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ) {
    return this.deliveries.list(
      user,
      parseDeliveryFilters(query),
    );
  }

  @Get(':id')
  @Roles('admin', 'porter', 'resident')
  @ApiOperation({
    summary: 'Consultar entrega autorizada',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.get(
      user,
      readUuid(id, 'id'),
    );
  }

  @Get(':id/pickup-eligible')
  @Roles('porter')
  @ApiOperation({
    summary: 'Listar personas autorizadas para retirar',
  })
  pickupEligible(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.pickupEligible(
      user,
      readUuid(id, 'id'),
    );
  }

  @Get(':id/pickup-code')
  @Roles('resident')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Consultar codigo de retiro autorizado',
  })
  pickupCode(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.pickupCode(
      user,
      readUuid(id, 'id'),
    );
  }

  @Get(':id/attachments')
  @Roles('admin', 'porter')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Listar adjuntos autorizados de una entrega',
  })
  listAttachments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.deliveries.listAttachments(
      user,
      readUuid(id, 'id'),
    );
  }

  @Get(':id/attachments/:attachmentId/url')
  @Roles('admin', 'porter')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Obtener URL firmada de un adjunto autorizado',
  })
  getAttachmentUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.deliveries.getAttachmentUrl(
      user,
      readUuid(id, 'id'),
      readUuid(
        attachmentId,
        'attachmentId',
      ),
    );
  }

  @Post()
  @Roles('porter')
  @ApiOperation({
    summary: 'Registrar una entrega',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.deliveries.create(
      user,
      parseDeliveryCreate(body),
    );
  }

  @Post(':id/photo')
  @Roles('porter')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: {
        fileSize: DELIVERY_FILE_MAX_BYTES + 1,
        files: 1,
        fields: 0,
      },
    }),
  )
  @ApiOperation({
    summary: 'Registrar fotografia de una entrega',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['photo'],
      properties: {
        photo: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  addPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() photo: DeliveryUpload | undefined,
  ) {
    return this.deliveries.addPhoto(
      user,
      readUuid(id, 'id'),
      photo,
    );
  }

  @Post(':id/assign')
  @HttpCode(200)
  @Roles('porter')
  @ApiOperation({
    summary: 'Asignar una entrega a una unidad',
  })
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.deliveries.assign(
      user,
      readUuid(id, 'id'),
      parseDeliveryAssign(body),
    );
  }

  @Post(':id/notify')
  @HttpCode(200)
  @Roles('porter')
  @ApiOperation({
    summary: 'Notificar una entrega al residente',
  })
  notify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    validateDeliveryNotifyBody(body);

    return this.deliveries.notify(
      user,
      readUuid(id, 'id'),
    );
  }

  @Post(':id/pickup')
  @HttpCode(200)
  @Roles('porter')
  @UseInterceptors(
    FileInterceptor('signature', {
      limits: {
        fileSize: DELIVERY_FILE_MAX_BYTES + 1,
        files: 1,
        fields: 3,
        fieldSize: 1024,
      },
    }),
  )
  @ApiConsumes(
    'application/json',
    'multipart/form-data',
  )
  @ApiOperation({
    summary: 'Registrar retiro mediante codigo o firma',
  })
  pickup(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @UploadedFile() signature: DeliveryUpload | undefined,
  ) {
    const deliveryId = readUuid(id, 'id');

    const input = parseDeliveryPickup(body);

    if (input.method === 'signature') {
      return this.deliveries.pickupBySignature(
        user,
        deliveryId,
        input,
        signature,
      );
    }

    if (signature) {
      throw new BadRequestException(
        'El retiro por codigo no admite una firma',
      );
    }

    return this.deliveries.pickupByCode(
      user,
      deliveryId,
      input,
    );
  }

}


