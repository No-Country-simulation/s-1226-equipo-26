BEGIN;

-- ED-211: Configuracion de reglas de espacios.

ALTER TABLE public.spaces
    ADD COLUMN opening_minute INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN closing_minute INTEGER NOT NULL DEFAULT 1440,
    ADD COLUMN max_advance_minutes INTEGER NOT NULL DEFAULT 43200;


-- Preservar las configuraciones existentes cuando la
-- anticipacion minima supera el nuevo valor por defecto.

UPDATE public.spaces
SET max_advance_minutes = min_advance_minutes
WHERE min_advance_minutes > max_advance_minutes;


-- Validar los horarios de apertura y cierre.
-- Se permiten franjas que cruzan la medianoche.

ALTER TABLE public.spaces
    ADD CONSTRAINT spaces_valid_opening_window
    CHECK (
        opening_minute >= 0
        AND opening_minute < 1440
        AND closing_minute > 0
        AND closing_minute <= 1440
        AND opening_minute <> closing_minute
    );


-- La anticipacion maxima debe ser positiva y no puede
-- ser inferior a la anticipacion minima configurada.

ALTER TABLE public.spaces
    ADD CONSTRAINT spaces_valid_max_advance
    CHECK (
        max_advance_minutes > 0
        AND max_advance_minutes >= min_advance_minutes
    );

COMMIT;
