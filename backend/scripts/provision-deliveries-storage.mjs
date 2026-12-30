import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'deliveries';

const FILE_SIZE_LIMIT = 5 * 1024 * 1024;

const MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
];

const url = process.env.SUPABASE_URL;

const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error(
    'Faltan las variables de entorno de Supabase.',
  );

  process.exit(1);
}

const supabase = createClient(url, key, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

async function main() {
  const { data: buckets, error: listError } =
    await supabase.storage.listBuckets();

  if (listError || !buckets) {
    throw new Error(
      'No se pudieron consultar los buckets.',
    );
  }

  const existing = buckets.find(
    (bucket) => bucket.id === BUCKET,
  );

  if (!existing) {
    const { error: createError } =
      await supabase.storage.createBucket(BUCKET, {
        public: false,
        fileSizeLimit: FILE_SIZE_LIMIT,
        allowedMimeTypes: MIME_TYPES,
      });

    if (createError) {
      throw new Error(
        'No se pudo crear el bucket de entregas.',
      );
    }

    console.log('Bucket deliveries creado.');
  } else {
    console.log('Bucket deliveries existente.');
  }

  const { data: bucket, error: readError } =
    await supabase.storage.getBucket(BUCKET);

  if (readError || !bucket) {
    throw new Error(
      'No se pudo verificar el bucket.',
    );
  }

  const allowed = bucket.allowed_mime_types ?? [];

  const validMimeTypes =
    allowed.length === MIME_TYPES.length &&
    MIME_TYPES.every(
      (mime) => allowed.includes(mime),
    );

  if (
    bucket.public !== false ||
    Number(bucket.file_size_limit) !== FILE_SIZE_LIMIT ||
    !validMimeTypes
  ) {
    throw new Error(
      'El bucket existente tiene una configuracion inesperada.',
    );
  }

  console.log('PASS: Bucket privado');
  console.log('PASS: Limite de 5 MiB');
  console.log('PASS: Formatos autorizados');
  console.log('ED-209: STORAGE CONFIGURADO');
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : 'Error de configuracion de Storage.',
  );

  process.exitCode = 1;
}
