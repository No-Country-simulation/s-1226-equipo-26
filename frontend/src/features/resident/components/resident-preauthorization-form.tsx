'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Info, LoaderCircle, QrCode, X } from 'lucide-react';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@/shared/components/ui/drawer';
import { cn } from '@/shared/lib/utils';
import {
  buildCreateVisitRequest,
  createResidentVisit,
  MAX_VISIT_OCCURRENCES,
  residentVisitQueryKeys,
} from '../services/resident-visits';
import type { CreateResidentPreauthorization } from '../types/resident-pass';
import {
  getResidentUnitLabel,
  useResidentUnit,
} from './resident-unit-context';

type FormMode = 'single' | 'recurring';

const fieldClass =
  'h-11 w-full rounded-xl border border-[#D8D8D0] bg-white px-3 text-sm text-[#0C0C09] outline-none transition focus:border-[#CA3500] focus:ring-2 focus:ring-[#CA3500]/20';
const labelClass = 'text-sm font-medium text-[#0C0C09]';
const maxRecurringPasses = MAX_VISIT_OCCURRENCES;

const weekdays = [
  { label: 'L', full: 'Lunes', selected: true },
  { label: 'M', full: 'Martes', selected: true },
  { label: 'X', full: 'Miércoles', selected: true },
  { label: 'J', full: 'Jueves', selected: true },
  { label: 'V', full: 'Viernes', selected: true },
  { label: 'S', full: 'Sábado', selected: false },
  { label: 'D', full: 'Domingo', selected: false },
];

const weekdayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
type FormErrors = Partial<
  Record<
    'visitorName' | 'reason' | 'date' | 'fromDate' | 'untilDate' | 'startTime' | 'endTime' | 'days',
    string
  >
>;

function localDateValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function todayValue() {
  return localDateValue(new Date());
}

function addDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDateValue(date);
}

function dateLabel(value: string) {
  const [year, month, day] = value.split('-');
  return `${day}/${month}/${year}`;
}

function visitDateLabel(value: string, today: string) {
  return value === today ? `Hoy · ${dateLabel(value)}` : dateLabel(value);
}

function getRecurringDates(start: string, end: string, selectedDays: string[]) {
  if (!start || !end || start > end || selectedDays.length === 0) return [];

  const dates: string[] = [];
  const current = new Date(`${start}T12:00:00`);
  const lastDate = new Date(`${end}T12:00:00`);

  while (current <= lastDate && dates.length <= maxRecurringPasses) {
    if (selectedDays.includes(weekdayNames[current.getDay()])) {
      dates.push(localDateValue(current));
    }
    current.setDate(current.getDate() + 1);
  }

  return dates;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs text-[#B91C1C]">
      {message}
    </p>
  );
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 767px)');
    const updateIsMobile = () => setIsMobile(mediaQuery.matches);

    updateIsMobile();
    mediaQuery.addEventListener('change', updateIsMobile);
    return () => mediaQuery.removeEventListener('change', updateIsMobile);
  }, []);

  return isMobile;
}

export function ResidentPreauthorizationForm({ mode }: { mode: FormMode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const {
    selectedUnit,
    isLoading: isUnitsLoading,
    isError: isUnitsError,
    error: unitsError,
  } = useResidentUnit();
  const isPreauthorizationRoute = pathname.startsWith('/resident/visits/new');
  const isRecurring = mode === 'recurring';
  const [visitorName, setVisitorName] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayValue);
  const [startTime, setStartTime] = useState(isRecurring ? '09:00' : '18:00');
  const [endTime, setEndTime] = useState(isRecurring ? '17:00' : '22:00');
  const [selectedDays, setSelectedDays] = useState(
    weekdays.filter((day) => day.selected).map((day) => day.full),
  );
  const [fromDate, setFromDate] = useState(todayValue);
  const [untilDate, setUntilDate] = useState(() => addDays(todayValue(), 14));
  const [feedback, setFeedback] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const submittingRef = useRef(false);
  const today = todayValue();
  const recurringDates = useMemo(
    () => getRecurringDates(fromDate, untilDate, selectedDays),
    [fromDate, selectedDays, untilDate],
  );

  function toggleDay(day: string) {
    setSelectedDays((current) =>
      current.includes(day) ? current.filter((value) => value !== day) : [...current, day],
    );
    clearErrors('days');
  }

  function clearErrors(...fields: Array<keyof FormErrors>) {
    setFeedback('');
    setErrors((current) => {
      const next = { ...current };
      fields.forEach((field) => delete next[field]);
      return next;
    });
  }

  function validateForm() {
    const nextErrors: FormErrors = {};
    const trimmedName = visitorName.trim();
    const trimmedReason = reason.trim();

    if (!trimmedName) nextErrors.visitorName = 'Ingresa el nombre del visitante.';
    if (!trimmedReason) nextErrors.reason = 'Indica el motivo de la visita.';
    if (!startTime) nextErrors.startTime = 'Selecciona una hora de inicio.';
    if (!endTime) nextErrors.endTime = 'Selecciona una hora de fin.';
    else if (startTime && endTime <= startTime) {
      nextErrors.endTime = 'La hora de fin debe ser posterior al inicio.';
    }

    if (isRecurring) {
      if (!fromDate) nextErrors.fromDate = 'Selecciona la fecha de inicio.';
      else if (fromDate < today) nextErrors.fromDate = 'La fecha de inicio no puede ser pasada.';

      if (!untilDate) nextErrors.untilDate = 'Selecciona la fecha de fin.';
      else if (fromDate && untilDate < fromDate) {
        nextErrors.untilDate = 'La fecha de fin debe ser igual o posterior al inicio.';
      }

      if (selectedDays.length === 0) nextErrors.days = 'Selecciona al menos un día.';
      else if (fromDate && untilDate && fromDate <= untilDate) {
        const matchingDates = getRecurringDates(fromDate, untilDate, selectedDays);
        if (matchingDates.length === 0) {
          nextErrors.days = 'El rango no contiene fechas para los días seleccionados.';
        } else if (matchingDates.length > maxRecurringPasses) {
          nextErrors.days = `La recurrencia puede generar hasta ${maxRecurringPasses} pases.`;
        } else if (
          startTime &&
          matchingDates.some(
            (matchingDate) =>
              new Date(`${matchingDate}T${startTime}:00`).getTime() <= Date.now(),
          )
        ) {
          nextErrors.startTime = 'La primera fecha y hora de inicio debe estar en el futuro.';
        }
      }
    } else if (!date) {
      nextErrors.date = 'Selecciona la fecha de la visita.';
    } else if (date < today) {
      nextErrors.date = 'La fecha no puede ser pasada.';
    } else if (
      startTime &&
      new Date(`${date}T${startTime}:00`).getTime() <= Date.now()
    ) {
      nextErrors.startTime = 'La fecha y hora de inicio debe estar en el futuro.';
    }

    return nextErrors;
  }

  async function generatePass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    if (!selectedUnit) {
      setFeedback(
        isUnitsError
          ? 'No se pudo cargar tu unidad. Reintenta la consulta antes de crear una visita.'
          : 'Necesitas una unidad asociada para crear una visita.',
      );
      return;
    }

    const validationErrors = validateForm();
    setErrors(validationErrors);

    if (Object.keys(validationErrors).length > 0) {
      setFeedback('Revisa los campos indicados antes de continuar.');
      return;
    }

    const passDateValues = isRecurring ? recurringDates : [date];
    const input: CreateResidentPreauthorization = {
      visitorName: visitorName.trim(),
      reason: reason.trim(),
      dateLabel: isRecurring
        ? `${dateLabel(fromDate)} al ${dateLabel(untilDate)}`
        : visitDateLabel(date, today),
      startTime,
      endTime,
      recurring: isRecurring,
      recurrence: isRecurring
        ? {
            fromDate,
            untilDate,
            weekdays: selectedDays,
          }
        : undefined,
      passDates: passDateValues.map((passDate) => ({
        date: passDate,
        label: visitDateLabel(passDate, today),
      })),
    };

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const response = await createResidentVisit(
        buildCreateVisitRequest(input, selectedUnit.id),
      );
      if (response.items.length !== input.passDates.length) {
        throw new Error('La API devolvió una cantidad inesperada de pases.');
      }
      await queryClient.invalidateQueries({
        queryKey: residentVisitQueryKeys.all,
      });
      router.push('/resident/visits?created=1');
    } catch (error) {
      setFeedback(
        error instanceof Error && error.message
          ? error.message
          : 'No se pudo crear la preautorización. Inténtalo nuevamente.',
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) router.replace('/resident/visits');
  }

  return (
    <Drawer
      open={isMobile !== null && isPreauthorizationRoute}
      onOpenChange={handleOpenChange}
      showSwipeHandle={isMobile === true}
      swipeDirection={isMobile ? 'down' : 'right'}
    >
      <DrawerContent className="h-[calc(100dvh_-_1rem)] max-h-[calc(100dvh_-_1rem)] w-[calc(100vw_-_1rem)] max-w-[calc(100vw_-_1rem)] rounded-t-3xl rounded-b-none border-x-0 border-t border-[#E8E8E3] bg-white p-0 text-[#0C0C09] md:w-[min(100vw,32rem)] md:max-w-[32rem] md:rounded-l-3xl md:rounded-r-none md:border-y-0 md:border-l md:border-r-0">
        <section className="flex h-full min-h-0 flex-col bg-white">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E8E8E3] px-4 py-4">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href="/resident/visits"
                aria-label="Volver a visitas"
                className="flex size-10 shrink-0 items-center justify-center rounded-full text-[#5C5C4C] hover:bg-[#F4F4F0]"
              >
                <ArrowLeft aria-hidden="true" size={20} />
              </Link>
              <div className="min-w-0">
                <DrawerTitle className="truncate font-[family-name:var(--font-heading)] text-lg font-semibold text-[#0C0C09]">
                  Nueva preautorización
                </DrawerTitle>
                <DrawerDescription className="truncate text-xs text-[#5C5C4C]">
                  {selectedUnit
                    ? getResidentUnitLabel(selectedUnit)
                    : isUnitsLoading
                      ? 'Cargando unidad...'
                      : 'Unidad no disponible'}
                </DrawerDescription>
              </div>
            </div>
            <button
              type="button"
              aria-label="Cerrar"
              onClick={() => handleOpenChange(false)}
              className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#E8E8E3] text-[#5C5C4C]"
            >
              <X aria-hidden="true" size={18} />
            </button>
          </header>
          <form onSubmit={generatePass} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {!selectedUnit && (
            <p
              role={isUnitsError ? 'alert' : 'status'}
              className={`rounded-xl px-3 py-2 text-sm ${
                isUnitsError
                  ? 'bg-[#FEE2E2] text-[#991B1B]'
                  : 'bg-[#FEF3C7] text-[#92400E]'
              }`}
            >
              {isUnitsLoading
                ? 'Cargando tus unidades...'
                : isUnitsError && unitsError instanceof Error
                  ? unitsError.message
                  : 'No tienes una unidad asociada para crear visitas.'}
            </p>
          )}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#F4F4F0] p-1">
            <Link
              href="/resident/visits/new"
              aria-current={!isRecurring ? 'page' : undefined}
              className={`flex h-10 items-center justify-center rounded-lg text-sm font-medium ${
                !isRecurring ? 'bg-white text-[#0C0C09] shadow-sm' : 'text-[#5C5C4C]'
              }`}
            >
              Puntual
            </Link>
            <Link
              href="/resident/visits/new/recurring"
              aria-current={isRecurring ? 'page' : undefined}
              className={`flex h-10 items-center justify-center rounded-lg text-sm font-medium ${
                isRecurring ? 'bg-white text-[#0C0C09] shadow-sm' : 'text-[#5C5C4C]'
              }`}
            >
              Recurrente
            </Link>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="visitor-name" className={labelClass}>
              Nombre del visitante *
            </label>
            <input
              id="visitor-name"
              required
              value={visitorName}
              onChange={(event) => {
                setVisitorName(event.target.value);
                clearErrors('visitorName');
              }}
              aria-invalid={Boolean(errors.visitorName)}
              aria-describedby={errors.visitorName ? 'visitor-name-error' : undefined}
              className={cn(fieldClass, errors.visitorName && 'border-[#B91C1C]')}
              autoComplete="name"
            />
            <FieldError id="visitor-name-error" message={errors.visitorName} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="visit-reason" className={labelClass}>
              Motivo *
            </label>
            {isRecurring ? (
              <input
                id="visit-reason"
                required
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  clearErrors('reason');
                }}
                aria-invalid={Boolean(errors.reason)}
                aria-describedby={errors.reason ? 'visit-reason-error' : undefined}
                className={cn(fieldClass, errors.reason && 'border-[#B91C1C]')}
              />
            ) : (
              <select
                id="visit-reason"
                required
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  clearErrors('reason');
                }}
                aria-invalid={Boolean(errors.reason)}
                aria-describedby={errors.reason ? 'visit-reason-error' : undefined}
                className={cn(fieldClass, errors.reason && 'border-[#B91C1C]')}
              >
                <option value="">Selecciona un motivo</option>
                <option>Visita social / familiar</option>
                <option>Servicio técnico / Mantenimiento</option>
                <option>Delivery / Encomienda</option>
                <option>Visita profesional</option>
                <option>Otro motivo</option>
              </select>
            )}
            <FieldError id="visit-reason-error" message={errors.reason} />
          </div>

          {isRecurring ? (
            <section className="space-y-4 rounded-2xl border border-[#E8E8E3] bg-[#FBFBF9] p-4">
              <h2 className="font-semibold">Recurrencia</h2>
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#5C5C4C]">Días habilitados</span>
                <div
                  className="grid grid-cols-7 gap-1.5"
                  role="group"
                  aria-label="Días habilitados"
                  aria-describedby={errors.days ? 'recurring-days-error' : undefined}
                >
                  {weekdays.map(({ label, full }) => {
                    const selected = selectedDays.includes(full);
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-label={full}
                        aria-pressed={selected}
                        onClick={() => toggleDay(full)}
                        className={`h-9 rounded-lg text-xs font-semibold ${
                          selected
                            ? 'bg-[#CA3500] text-white'
                            : 'border border-[#E8E8E3] bg-white text-[#5C5C4C]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <FieldError id="recurring-days-error" message={errors.days} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="from-date" className="text-xs font-medium">Desde *</label>
                  <input
                    id="from-date"
                    type="date"
                    required
                    min={today}
                    value={fromDate}
                    onChange={(event) => {
                      setFromDate(event.target.value);
                      clearErrors('fromDate', 'untilDate', 'days');
                    }}
                    aria-invalid={Boolean(errors.fromDate)}
                    aria-describedby={errors.fromDate ? 'from-date-error' : undefined}
                    className={cn(
                      fieldClass,
                      'px-2 text-xs',
                      errors.fromDate && 'border-[#B91C1C]',
                    )}
                  />
                  <FieldError id="from-date-error" message={errors.fromDate} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="until-date" className="text-xs font-medium">Hasta *</label>
                  <input
                    id="until-date"
                    type="date"
                    required
                    min={fromDate || today}
                    value={untilDate}
                    onChange={(event) => {
                      setUntilDate(event.target.value);
                      clearErrors('untilDate', 'days');
                    }}
                    aria-invalid={Boolean(errors.untilDate)}
                    aria-describedby={errors.untilDate ? 'until-date-error' : undefined}
                    className={cn(
                      fieldClass,
                      'px-2 text-xs',
                      errors.untilDate && 'border-[#B91C1C]',
                    )}
                  />
                  <FieldError id="until-date-error" message={errors.untilDate} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="start-time" className="text-xs font-medium">Hora inicio *</label>
                  <input
                    id="start-time"
                    type="time"
                    required
                    value={startTime}
                    onChange={(event) => {
                      setStartTime(event.target.value);
                      clearErrors('startTime', 'endTime');
                    }}
                    aria-invalid={Boolean(errors.startTime)}
                    aria-describedby={errors.startTime ? 'start-time-error' : undefined}
                    className={cn(
                      fieldClass,
                      'font-mono',
                      errors.startTime && 'border-[#B91C1C]',
                    )}
                  />
                  <FieldError id="start-time-error" message={errors.startTime} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="end-time" className="text-xs font-medium">Hora fin *</label>
                  <input
                    id="end-time"
                    type="time"
                    required
                    value={endTime}
                    onChange={(event) => {
                      setEndTime(event.target.value);
                      clearErrors('endTime');
                    }}
                    aria-invalid={Boolean(errors.endTime)}
                    aria-describedby={errors.endTime ? 'end-time-error' : undefined}
                    className={cn(fieldClass, 'font-mono', errors.endTime && 'border-[#B91C1C]')}
                  />
                  <FieldError id="end-time-error" message={errors.endTime} />
                </div>
              </div>
            </section>
          ) : (
            <>
              <div className="space-y-1.5">
                <label htmlFor="visit-date" className={labelClass}>Fecha *</label>
                <input
                  id="visit-date"
                  type="date"
                  required
                  min={today}
                  value={date}
                  onChange={(event) => {
                    setDate(event.target.value);
                    clearErrors('date');
                  }}
                  aria-invalid={Boolean(errors.date)}
                  aria-describedby={errors.date ? 'visit-date-error' : undefined}
                  className={cn(fieldClass, errors.date && 'border-[#B91C1C]')}
                />
                <FieldError id="visit-date-error" message={errors.date} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="start-time" className={labelClass}>Hora desde *</label>
                  <input
                    id="start-time"
                    type="time"
                    required
                    value={startTime}
                    onChange={(event) => {
                      setStartTime(event.target.value);
                      clearErrors('startTime', 'endTime');
                    }}
                    aria-invalid={Boolean(errors.startTime)}
                    aria-describedby={errors.startTime ? 'start-time-error' : undefined}
                    className={cn(
                      fieldClass,
                      'font-mono',
                      errors.startTime && 'border-[#B91C1C]',
                    )}
                  />
                  <FieldError id="start-time-error" message={errors.startTime} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="end-time" className={labelClass}>Hora hasta *</label>
                  <input
                    id="end-time"
                    type="time"
                    required
                    value={endTime}
                    onChange={(event) => {
                      setEndTime(event.target.value);
                      clearErrors('endTime');
                    }}
                    aria-invalid={Boolean(errors.endTime)}
                    aria-describedby={errors.endTime ? 'end-time-error' : undefined}
                    className={cn(fieldClass, 'font-mono', errors.endTime && 'border-[#B91C1C]')}
                  />
                  <FieldError id="end-time-error" message={errors.endTime} />
                </div>
              </div>
            </>
          )}

          {isRecurring && (
            <div className="flex items-start gap-2 rounded-xl border border-[#BFDBFE] bg-[#DBEAFE] px-3 py-2.5 text-sm text-[#1E3A8A]">
              <Info aria-hidden="true" className="mt-0.5 shrink-0" size={17} />
              <p>
                Se generará un pase por cada fecha seleccionada ({recurringDates.length}/
                {maxRecurringPasses} máximo).
              </p>
            </div>
          )}
          {feedback && (
            <p role="alert" className="rounded-xl bg-[#FEE2E2] px-3 py-2 text-sm text-[#991B1B]">
              {feedback}
            </p>
          )}
        </div>

            <footer className="shrink-0 border-t border-[#E8E8E3] bg-[#FBFBF9] p-4 pb-[max(env(safe-area-inset-bottom),16px)]">
              <button
                type="submit"
                disabled={isSubmitting || !selectedUnit}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#CA3500] text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#9F2D00] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? (
                  <LoaderCircle aria-hidden="true" className="animate-spin" size={19} />
                ) : (
                  <QrCode aria-hidden="true" size={19} />
                )}
                {isSubmitting
                  ? 'Creando pase...'
                  : isRecurring
                    ? `Generar ${recurringDates.length} pases`
                    : 'Generar Pase QR'}
              </button>
            </footer>
          </form>
        </section>
      </DrawerContent>
    </Drawer>
  );
}
