export function loadDeliveryCodeSecret(
  source: NodeJS.ProcessEnv = process.env,
): Buffer {
  const secret = source.DELIVERY_CODE_SECRET?.trim();

  if (!secret || !/^[a-fA-F0-9]{64}$/.test(secret)) {
    throw new Error(
      'DELIVERY_CODE_SECRET debe contener 32 bytes en formato hexadecimal.',
    );
  }

  return Buffer.from(secret, 'hex');
}
