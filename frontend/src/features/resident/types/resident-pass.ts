export interface CreateResidentPreauthorization {
  visitorName: string;
  reason: string;
  dateLabel: string;
  startTime: string;
  endTime: string;
  recurring: boolean;
  recurrence?: {
    fromDate: string;
    untilDate: string;
    weekdays: string[];
  };
  passDates: Array<{ date: string; label: string }>;
}
