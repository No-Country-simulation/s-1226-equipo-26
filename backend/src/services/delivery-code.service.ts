import { createHmac } from 'node:crypto';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CODE_PATTERN = /^[0-9]{6}$/;

export class DeliveryCodeService {
  private readonly secret: Buffer;

  constructor(secret: Buffer) {
    if (secret.length !== 32) {
      throw new Error(
        'La clave criptografica de deliveries debe tener 32 bytes.',
      );
    }

    this.secret = Buffer.from(secret);
  }

  deriveCode(deliveryId: string): string {
    const id = this.normalizeDeliveryId(deliveryId);

    const digest = this.hmac(
      `ediflow:delivery:code:v1:${id}`,
    );

    const value = digest.readUIntBE(0, 6);

    return String(value % 1_000_000).padStart(6, '0');
  }

  proofForCode(
    deliveryId: string,
    code: string,
  ): string {
    const id = this.normalizeDeliveryId(deliveryId);

    if (code.length !== 6 || !CODE_PATTERN.test(code)) {
      throw new Error(
        'El codigo de retiro debe contener seis digitos.',
      );
    }

    return this.hmac(
      `ediflow:delivery:proof:v1:${id}:${code}`,
    ).toString('hex');
  }

  initialProof(deliveryId: string): string {
    return this.proofForCode(
      deliveryId,
      this.deriveCode(deliveryId),
    );
  }

  private hmac(message: string): Buffer {
    return createHmac('sha256', this.secret)
      .update(message, 'utf8')
      .digest();
  }

  private normalizeDeliveryId(deliveryId: string): string {
    if (
      deliveryId.length !== 36 ||
      !UUID_PATTERN.test(deliveryId)
    ) {
      throw new Error(
        'El identificador de entrega debe ser un UUID valido.',
      );
    }

    return deliveryId.toLowerCase();
  }
}
