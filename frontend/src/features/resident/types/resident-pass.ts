export interface ResidentVisitPass {
  date: string;
  code: string;
  state: 'Vigente' | 'Usado' | 'Cancelado';
}

export interface ResidentPassData {
  code: string;
  date: string;
  visitorName: string;
  dateLabel: string;
  startTime: string;
  endTime: string;
  reason: string;
}

export interface ResidentVisitData {
  id: string;
  visitor: string;
  type: string;
  date: string;
  time: string;
  reason: string;
  code: string;
  recurring?: boolean;
  recurrence?: {
    fromDate: string;
    untilDate: string;
    weekdays: string[];
  };
  passes?: ResidentVisitPass[];
}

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
