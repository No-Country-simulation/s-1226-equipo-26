import {
  loadDeliveryCodeSecret,
} from './delivery-code.config.js';

describe('loadDeliveryCodeSecret', () => {
  it('carga una clave hexadecimal de 32 bytes', () => {
    const secret = loadDeliveryCodeSecret({
      DELIVERY_CODE_SECRET: '11'.repeat(32),
    });

    expect(secret).toHaveLength(32);
  });

  it.each([
    undefined,
    '',
    'clave-corta',
    'zz'.repeat(32),
    '11'.repeat(31),
    '11'.repeat(33),
  ])('rechaza una clave ausente o invalida', (value) => {
    expect(() =>
      loadDeliveryCodeSecret({
        DELIVERY_CODE_SECRET: value,
      }),
    ).toThrow(/DELIVERY_CODE_SECRET/);
  });
});
