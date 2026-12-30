import { DeliveryCodeService } from './delivery-code.service.js';

const deliveryId =
  'ed1f1000-0000-4000-8000-000000000001';

const leadingZeroDeliveryId =
  'ed1f1000-0000-4000-8000-000000000003';

const testSecret = Buffer.from('11'.repeat(32), 'hex');

describe('DeliveryCodeService', () => {
  const service = new DeliveryCodeService(testSecret);

  it('genera exactamente seis digitos', () => {
    expect(service.deriveCode(deliveryId))
      .toMatch(/^[0-9]{6}$/);
  });

  it('genera un codigo determinista', () => {
    expect(service.deriveCode(deliveryId))
      .toBe('374741');

    expect(service.deriveCode(deliveryId))
      .toBe(service.deriveCode(deliveryId));
  });

  it('conserva los ceros iniciales', () => {
    expect(service.deriveCode(leadingZeroDeliveryId))
      .toBe('039080');
  });

  it('normaliza UUID en mayusculas', () => {
    expect(
      service.deriveCode(deliveryId.toUpperCase()),
    ).toBe(service.deriveCode(deliveryId));
  });

  it('genera una prueba criptografica hexadecimal', () => {
    expect(service.initialProof(deliveryId))
      .toMatch(/^[0-9a-f]{64}$/);
  });

  it('genera la prueba esperada', () => {
    expect(service.initialProof(deliveryId)).toBe(
      'e035869a0fbec17d9a3c3b9fa010d45ec556234b7fb69d98b7771ef0fc58faac',
    );
  });

  it('reproduce la prueba utilizando el codigo correcto', () => {
    const code = service.deriveCode(deliveryId);

    expect(service.proofForCode(deliveryId, code))
      .toBe(service.initialProof(deliveryId));
  });

  it('genera una prueba diferente para un codigo incorrecto', () => {
    expect(service.proofForCode(deliveryId, '000000'))
      .not.toBe(service.initialProof(deliveryId));
  });

  it('vincula la prueba con la entrega', () => {
    expect(service.proofForCode(deliveryId, '123456'))
      .not.toBe(
        service.proofForCode(
          leadingZeroDeliveryId,
          '123456',
        ),
      );
  });

  it('genera pruebas diferentes con otra clave', () => {
    const other = new DeliveryCodeService(
      Buffer.from('22'.repeat(32), 'hex'),
    );

    expect(other.initialProof(deliveryId))
      .not.toBe(service.initialProof(deliveryId));
  });

  it.each([
    '12345',
    '1234567',
    'abcdef',
    '12 456',
    '123456\n',
  ])('rechaza el codigo invalido %j', (code) => {
    expect(() =>
      service.proofForCode(deliveryId, code),
    ).toThrow();
  });

  it('rechaza identificadores invalidos', () => {
    expect(() =>
      service.deriveCode('identificador-invalido'),
    ).toThrow();
  });

  it('rechaza claves de longitud incorrecta', () => {
    expect(() =>
      new DeliveryCodeService(Buffer.alloc(8)),
    ).toThrow();
  });
});
