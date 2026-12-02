import { z } from 'zod';
import { newPasswordSchema, refineNewPassword } from '../password';
import { INDUSTRIES, type Industry, type ServiceModel } from '../constants';
import type { createResourceSchema, createServiceSchema } from '../universal/schemas';
import { restaurantTemplateV1 } from './restaurant.v1';

/**
 * Industry templates v1 (spec §2, §3 step 2). Applied by POST /v1/admin/setup/industry to a DRAFT tenant:
 * business hours (ServicePeriod rows), resources (+ own hours), services (+ resource links by role),
 * weekly session rules for CAPACITY_SESSION services and nightly rate rules for NIGHTLY_STAY services.
 * Everything stays editable afterwards. Templates hold no personal or clinical data.
 * Prices are minor units in the tenant currency (the numbers are used as-is for any currency).
 */

export const INDUSTRY_TEMPLATE_VERSION = 'v1';

export interface TemplateHours {
  weekdays: number[];
  startTime: string;
  endTime: string;
}

export interface TemplateResource {
  resource: z.input<typeof createResourceSchema>;
  /** Own working hours; omitted = follows business hours. */
  hours?: TemplateHours[];
}

export interface TemplateSessionRule {
  weekdays: number[];
  /** Local start times HH:mm. */
  times: string[];
  capacity: number;
  /** Instructor / room resource name (allocated for the session's duration). */
  resource?: string;
}

export interface TemplateService {
  service: z.input<typeof createServiceSchema>;
  /** Resource name + role. A booking needs one free resource per distinct role. */
  links: { resource: string; role: string }[];
  /** CAPACITY_SESSION: weekly schedule; sessions are generated for the next 28 days. */
  sessions?: TemplateSessionRule[];
  /** NIGHTLY_STAY: nightly price on these weekdays (e.g. Fri/Sat nights), written as RateOverride rows. */
  rateRules?: { weekdays: number[]; priceMinor: number }[];
}

export interface IndustryTemplate {
  industry: Industry;
  version: string;
  label: string;
  description: string;
  /** Restaurants use the table template (POST /v1/admin/setup/auto-populate) instead of services. */
  tableTemplate?: string;
  businessHours: TemplateHours[];
  resources: TemplateResource[];
  services: TemplateService[];
}

/** How many days of sessions the setup generates for CAPACITY_SESSION services. */
export const TEMPLATE_SESSION_DAYS = 28;
/** How many days of weekend rate overrides the setup writes for NIGHTLY_STAY services. */
export const TEMPLATE_RATE_DAYS = 180;

const ALL = [1, 2, 3, 4, 5, 6, 7];
const WEEKDAYS = [1, 2, 3, 4, 5];
const staff = (name: string, description?: string, hours?: TemplateHours[]): TemplateResource => ({
  resource: { type: 'STAFF', name, ...(description ? { description } : {}) },
  ...(hours ? { hours } : {}),
});
const linksTo = (names: string[], role: string) => names.map((resource) => ({ resource, role }));

const restaurant: IndustryTemplate = {
  industry: 'restaurant',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Restaurant / café',
  description: 'Tables, seating areas and party sizes with turn times. Uses the table template (areas, tables, lunch and dinner).',
  tableTemplate: `restaurant.${restaurantTemplateV1.version}`,
  businessHours: [],
  resources: [],
  services: [],
};

const SALON_STYLISTS = ['Alex Rivera', 'Jordan Lee', 'Sam Patel'];
const SALON_CHAIRS = ['Chair 1', 'Chair 2', 'Chair 3'];
const salonLinks = [...linksTo(SALON_STYLISTS, 'stylist'), ...linksTo(SALON_CHAIRS, 'chair')];
const salon: IndustryTemplate = {
  industry: 'salon',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Salon / spa / barber',
  description: 'Treatments booked with a professional and a chair, with clean-up buffers and a deposit on long colour services.',
  businessHours: [
    { weekdays: [2, 3, 4, 5, 6], startTime: '09:00', endTime: '19:00' },
    { weekdays: [7], startTime: '10:00', endTime: '16:00' },
  ],
  resources: [
    staff('Alex Rivera', 'Senior stylist, colour specialist'),
    staff('Jordan Lee', 'Stylist'),
    staff('Sam Patel', 'Barber and stylist', [{ weekdays: [3, 4, 5, 6], startTime: '12:00', endTime: '19:00' }]),
    ...SALON_CHAIRS.map((name, i) => ({ resource: { type: 'CHAIR' as const, name, sortOrder: i } })),
  ],
  services: [
    {
      service: { model: 'TIME_SLOT', name: "Women's cut & style", category: 'Hair', durationMinutes: 60, bufferAfterMinutes: 10, priceMinor: 6500, paymentMode: 'PAY_ON_ARRIVAL', cancelCutoffMinutes: 1440, sortOrder: 0 },
      links: salonLinks,
    },
    {
      service: { model: 'TIME_SLOT', name: "Men's cut", category: 'Hair', durationMinutes: 30, bufferAfterMinutes: 5, priceMinor: 3500, paymentMode: 'PAY_ON_ARRIVAL', cancelCutoffMinutes: 720, sortOrder: 1 },
      links: salonLinks,
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Colour & highlights',
        category: 'Colour',
        description: 'Full colour or highlights, includes toner and blow-dry. A deposit secures the appointment.',
        durationMinutes: 120,
        bufferAfterMinutes: 15,
        priceMinor: 15000,
        paymentMode: 'DEPOSIT',
        depositMinor: 3000,
        cancelCutoffMinutes: 2880,
        intakeFields: [{ key: 'patch_test', label: 'I have had a skin patch test in the last 6 months', type: 'checkbox', required: false }],
        sortOrder: 2,
      },
      links: [...linksTo(['Alex Rivera', 'Jordan Lee'], 'stylist'), ...linksTo(SALON_CHAIRS, 'chair')],
    },
    {
      service: { model: 'TIME_SLOT', name: 'Blow-dry', category: 'Hair', durationMinutes: 45, bufferAfterMinutes: 5, priceMinor: 4000, paymentMode: 'PAY_ON_ARRIVAL', sortOrder: 3 },
      links: salonLinks,
    },
  ],
};

const DOCTORS = ['Dr. Anika Patel', 'Dr. Daniel Kim'];
const EXAM_ROOMS = ['Exam room 1', 'Exam room 2'];
const medical: IndustryTemplate = {
  industry: 'medical',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Medical',
  description: 'Appointments with a provider and a treatment room. Minimal intake (no clinical data), new-patient exams are approved by staff.',
  businessHours: [{ weekdays: WEEKDAYS, startTime: '08:00', endTime: '17:00' }],
  resources: [
    staff('Dr. Anika Patel', 'General practitioner'),
    staff('Dr. Daniel Kim', 'Family physician', [{ weekdays: [1, 2, 3, 4], startTime: '09:00', endTime: '17:00' }]),
    staff('Nurse Maria Lopez', 'Practice nurse'),
    ...EXAM_ROOMS.map((name, i) => ({ resource: { type: 'ROOM' as const, name, sortOrder: i } })),
  ],
  services: [
    {
      service: {
        model: 'TIME_SLOT',
        name: 'General check-up',
        category: 'Preventive',
        durationMinutes: 45,
        bufferAfterMinutes: 10,
        priceMinor: 12000,
        paymentMode: 'PAY_ON_ARRIVAL',
        cancelCutoffMinutes: 1440,
        intakeFields: [{ key: 'new_patient', label: 'Are you a new patient?', type: 'select', options: ['No', 'Yes'], required: true }],
        sortOrder: 0,
      },
      links: [...linksTo(['Nurse Maria Lopez', ...DOCTORS], 'provider'), ...linksTo(EXAM_ROOMS, 'room')],
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'New patient exam',
        category: 'Consultation',
        description: 'Comprehensive first visit. Our team confirms your request within one business day.',
        durationMinutes: 60,
        bufferAfterMinutes: 10,
        priceMinor: 15000,
        paymentMode: 'PAY_ON_ARRIVAL',
        requiresApproval: true,
        minNoticeMinutes: 1440,
        cancelCutoffMinutes: 1440,
        sortOrder: 1,
      },
      links: [...linksTo(DOCTORS, 'provider'), ...linksTo(EXAM_ROOMS, 'room')],
    },
    {
      service: { model: 'TIME_SLOT', name: 'Emergency visit', category: 'Urgent', durationMinutes: 30, bufferAfterMinutes: 15, priceMinor: 9000, paymentMode: 'PAY_ON_ARRIVAL', minNoticeMinutes: 30, cancelCutoffMinutes: 60, sortOrder: 2 },
      links: [...linksTo(DOCTORS, 'provider'), ...linksTo(EXAM_ROOMS, 'room')],
    },
  ],
};

const CONSULTANTS = ['Morgan Reyes', 'Priya Shah'];
const consulting: IndustryTemplate = {
  industry: 'consulting',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Consultants / accountants / legal',
  description: 'Staff time for video or in-person meetings, with prepaid or deposit-secured billable consultations.',
  businessHours: [{ weekdays: WEEKDAYS, startTime: '09:00', endTime: '17:00' }],
  resources: [staff('Morgan Reyes', 'Partner'), staff('Priya Shah', 'Associate')],
  services: [
    {
      service: { model: 'TIME_SLOT', name: 'Free intro call', category: 'Intro', durationMinutes: 30, priceMinor: 0, paymentMode: 'FREE', fulfillment: 'VIRTUAL', bufferAfterMinutes: 10, minNoticeMinutes: 240, sortOrder: 0 },
      links: linksTo(CONSULTANTS, 'consultant'),
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Strategy session',
        category: 'Advisory',
        durationMinutes: 60,
        priceMinor: 25000,
        paymentMode: 'FULL_PREPAY',
        fulfillment: 'VIRTUAL',
        bufferAfterMinutes: 15,
        minNoticeMinutes: 1440,
        cancelCutoffMinutes: 2880,
        intakeFields: [
          { key: 'company_name', label: 'Company name', type: 'text', required: false },
          { key: 'topic', label: 'What would you like to discuss?', type: 'textarea', required: true },
        ],
        sortOrder: 1,
      },
      links: linksTo(['Morgan Reyes'], 'consultant'),
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Tax consultation',
        category: 'Tax',
        durationMinutes: 90,
        priceMinor: 30000,
        paymentMode: 'DEPOSIT',
        depositPercent: 50,
        bufferAfterMinutes: 15,
        minNoticeMinutes: 1440,
        cancelCutoffMinutes: 2880,
        intakeFields: [{ key: 'tax_year', label: 'Tax year', type: 'select', options: ['2025', '2026'], required: true }],
        sortOrder: 2,
      },
      links: linksTo(CONSULTANTS, 'consultant'),
    },
  ],
};

const education: IndustryTemplate = {
  industry: 'education',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Education / tutoring / classes',
  description: 'Group classes with seat limits on a weekly schedule, plus private tutoring with an instructor.',
  businessHours: [
    { weekdays: WEEKDAYS, startTime: '15:00', endTime: '20:00' },
    { weekdays: [6], startTime: '09:00', endTime: '14:00' },
  ],
  resources: [staff('Elena Alvarez', 'Maths tutor'), staff('David Okafor', 'Test-prep instructor'), { resource: { type: 'ROOM', name: 'Classroom A', capacity: 12 } }],
  services: [
    {
      service: {
        model: 'CAPACITY_SESSION',
        name: 'Maths group tutoring (grades 6–8)',
        category: 'Group classes',
        durationMinutes: 60,
        priceMinor: 3000,
        priceUnit: 'PER_PERSON',
        paymentMode: 'FULL_PREPAY',
        maxQuantity: 2,
        minNoticeMinutes: 120,
        cancelCutoffMinutes: 720,
        intakeFields: [{ key: 'student_grade', label: 'Student grade', type: 'select', options: ['6', '7', '8'], required: true }],
        sortOrder: 0,
      },
      links: linksTo(['Elena Alvarez'], 'instructor'),
      sessions: [{ weekdays: [1, 3], times: ['16:00'], capacity: 8, resource: 'Elena Alvarez' }],
    },
    {
      service: {
        model: 'CAPACITY_SESSION',
        name: 'SAT prep workshop',
        category: 'Group classes',
        durationMinutes: 120,
        priceMinor: 6000,
        priceUnit: 'PER_PERSON',
        paymentMode: 'FULL_PREPAY',
        maxQuantity: 2,
        cancelCutoffMinutes: 1440,
        sortOrder: 1,
      },
      links: linksTo(['David Okafor'], 'instructor'),
      sessions: [{ weekdays: [6], times: ['10:00'], capacity: 12, resource: 'David Okafor' }],
    },
    {
      service: { model: 'TIME_SLOT', name: 'Private tutoring (1:1)', category: 'Private', durationMinutes: 60, priceMinor: 5500, paymentMode: 'PAY_ON_ARRIVAL', bufferAfterMinutes: 10, sortOrder: 2 },
      links: linksTo(['Elena Alvarez', 'David Okafor'], 'tutor'),
    },
  ],
};

const fitness: IndustryTemplate = {
  industry: 'fitness',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Fitness / gyms / sports',
  description: 'Group classes with capacity on a weekly timetable, and personal training with a trainer.',
  businessHours: [
    { weekdays: WEEKDAYS, startTime: '06:00', endTime: '21:00' },
    { weekdays: [6, 7], startTime: '08:00', endTime: '18:00' },
  ],
  resources: [staff('Maya Chen', 'Yoga instructor'), staff('Chris Morgan', 'Strength & conditioning coach'), staff('Taylor Brooks', 'Personal trainer'), { resource: { type: 'ROOM', name: 'Studio', capacity: 25 } }],
  services: [
    {
      service: { model: 'CAPACITY_SESSION', name: 'Vinyasa yoga', category: 'Classes', durationMinutes: 60, priceMinor: 2000, priceUnit: 'PER_PERSON', paymentMode: 'PAY_ON_ARRIVAL', maxQuantity: 2, minNoticeMinutes: 30, cancelCutoffMinutes: 120, sortOrder: 0 },
      links: linksTo(['Maya Chen'], 'instructor'),
      sessions: [
        { weekdays: [1, 3, 5], times: ['07:00'], capacity: 20, resource: 'Maya Chen' },
        { weekdays: [2, 4], times: ['18:00'], capacity: 20, resource: 'Maya Chen' },
      ],
    },
    {
      service: { model: 'CAPACITY_SESSION', name: 'HIIT bootcamp', category: 'Classes', durationMinutes: 45, priceMinor: 1800, priceUnit: 'PER_PERSON', paymentMode: 'PAY_ON_ARRIVAL', maxQuantity: 2, minNoticeMinutes: 30, cancelCutoffMinutes: 120, sortOrder: 1 },
      links: linksTo(['Chris Morgan'], 'instructor'),
      sessions: [
        { weekdays: [2, 4], times: ['07:00'], capacity: 15, resource: 'Chris Morgan' },
        { weekdays: [6], times: ['09:00'], capacity: 15, resource: 'Chris Morgan' },
      ],
    },
    {
      service: { model: 'CAPACITY_SESSION', name: 'Spin class', category: 'Classes', durationMinutes: 45, priceMinor: 1800, priceUnit: 'PER_PERSON', paymentMode: 'PAY_ON_ARRIVAL', maxQuantity: 2, minNoticeMinutes: 30, cancelCutoffMinutes: 120, sortOrder: 2 },
      links: linksTo(['Chris Morgan'], 'instructor'),
      sessions: [{ weekdays: [1, 3], times: ['18:00'], capacity: 12, resource: 'Chris Morgan' }],
    },
    {
      service: { model: 'TIME_SLOT', name: 'Personal training', category: 'Personal', durationMinutes: 60, priceMinor: 7000, paymentMode: 'PAY_ON_ARRIVAL', bufferAfterMinutes: 10, cancelCutoffMinutes: 720, sortOrder: 3 },
      links: linksTo(['Taylor Brooks', 'Chris Morgan'], 'trainer'),
    },
  ],
};

const KINGS = ['Room 101', 'Room 102', 'Room 103', 'Room 104'];
const SUITES = ['Suite 201', 'Suite 202', 'Suite 203'];
const hotel: IndustryTemplate = {
  industry: 'hotel',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Hotel / B&B / short stays',
  description: 'Room types booked by the night with nightly inventory, minimum stays, weekend rates and a 20% deposit.',
  businessHours: [{ weekdays: ALL, startTime: '00:00', endTime: '23:59' }],
  resources: [
    ...KINGS.map((name, i) => ({ resource: { type: 'ROOM' as const, name, capacity: 2, attributes: { bed: 'King', floor: 1 }, sortOrder: i } })),
    ...SUITES.map((name, i) => ({ resource: { type: 'ROOM' as const, name, capacity: 4, attributes: { bed: 'King + sofa bed', floor: 2 }, sortOrder: 10 + i } })),
  ],
  services: [
    {
      service: {
        model: 'NIGHTLY_STAY',
        name: 'Deluxe King',
        category: 'Rooms',
        description: 'King bed, harbour view, sleeps 2.',
        durationMinutes: 1440,
        priceMinor: 18900,
        priceUnit: 'PER_NIGHT',
        taxRateBps: 1200,
        paymentMode: 'DEPOSIT',
        depositPercent: 20,
        maxQuantity: 3,
        minNights: 1,
        maxNights: 14,
        checkInTime: '15:00',
        checkOutTime: '11:00',
        minNoticeMinutes: 0,
        maxDaysAhead: 365,
        cancelCutoffMinutes: 2880,
        sortOrder: 0,
      },
      links: linksTo(KINGS, 'primary'),
      rateRules: [{ weekdays: [5, 6], priceMinor: 22900 }],
    },
    {
      service: {
        model: 'NIGHTLY_STAY',
        name: 'Family Suite',
        category: 'Rooms',
        description: 'Separate living area with sofa bed, sleeps 4.',
        durationMinutes: 1440,
        priceMinor: 26900,
        priceUnit: 'PER_NIGHT',
        taxRateBps: 1200,
        paymentMode: 'DEPOSIT',
        depositPercent: 20,
        maxQuantity: 2,
        minNights: 2,
        maxNights: 14,
        checkInTime: '15:00',
        checkOutTime: '11:00',
        minNoticeMinutes: 0,
        maxDaysAhead: 365,
        cancelCutoffMinutes: 2880,
        sortOrder: 1,
      },
      links: linksTo(SUITES, 'primary'),
      rateRules: [{ weekdays: [5, 6], priceMinor: 31900 }],
    },
  ],
};

const BIKES = ['City bike 01', 'City bike 02', 'City bike 03', 'City bike 04', 'City bike 05', 'City bike 06'];
const EBIKES = ['E-bike 01', 'E-bike 02', 'E-bike 03', 'E-bike 04'];
const rental: IndustryTemplate = {
  industry: 'rental',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Equipment / vehicle rental',
  description: 'Assets rented by the hour with pickup and return inside opening hours, several units per booking.',
  businessHours: [{ weekdays: ALL, startTime: '08:00', endTime: '20:00' }],
  resources: [
    ...BIKES.map((name, i) => ({ resource: { type: 'EQUIPMENT' as const, name, attributes: { kind: 'city' }, sortOrder: i } })),
    ...EBIKES.map((name, i) => ({ resource: { type: 'EQUIPMENT' as const, name, attributes: { kind: 'electric' }, sortOrder: 10 + i } })),
  ],
  services: [
    {
      service: {
        model: 'RESOURCE_WINDOW',
        name: 'City bike rental',
        category: 'Bikes',
        description: 'Comfortable 7-speed city bike with lock and lights. Priced per hour, up to 8 hours.',
        durationMinutes: 60,
        maxDurationMinutes: 480,
        slotIntervalMinutes: 30,
        bufferAfterMinutes: 15,
        priceMinor: 1200,
        priceUnit: 'PER_UNIT_TIME',
        paymentMode: 'PAY_ON_ARRIVAL',
        maxQuantity: 4,
        minNoticeMinutes: 30,
        cancelCutoffMinutes: 120,
        intakeFields: [{ key: 'helmets', label: 'Number of helmets needed', type: 'number', required: false }],
        sortOrder: 0,
      },
      links: linksTo(BIKES, 'primary'),
    },
    {
      service: {
        model: 'RESOURCE_WINDOW',
        name: 'E-bike rental',
        category: 'Bikes',
        description: 'Pedal-assist e-bike, 80 km range. A refundable damage deposit is taken online.',
        durationMinutes: 60,
        maxDurationMinutes: 480,
        slotIntervalMinutes: 30,
        bufferAfterMinutes: 30,
        priceMinor: 2200,
        priceUnit: 'PER_UNIT_TIME',
        paymentMode: 'DEPOSIT',
        depositMinor: 2000,
        maxQuantity: 4,
        minNoticeMinutes: 30,
        cancelCutoffMinutes: 120,
        sortOrder: 1,
      },
      links: linksTo(EBIKES, 'primary'),
    },
  ],
};

const BAYS = ['Bay 1', 'Bay 2'];
const TECHS = ['Ray Johnson', 'Dana Kowalski'];
const vehicleFields = [
  { key: 'vehicle_plate', label: 'Licence plate', type: 'text' as const, required: true },
  { key: 'vehicle_model', label: 'Make and model', type: 'text' as const, required: false },
];
const auto: IndustryTemplate = {
  industry: 'auto',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Vehicle repair / car wash',
  description: 'A bay and a technician per job, with vehicle details captured at booking and buffers between jobs.',
  businessHours: [{ weekdays: [1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' }],
  resources: [
    ...BAYS.map((name, i) => ({ resource: { type: 'BAY' as const, name, sortOrder: i } })),
    staff('Ray Johnson', 'Detailing technician'),
    staff('Dana Kowalski', 'Service technician'),
  ],
  services: [
    {
      service: { model: 'TIME_SLOT', name: 'Express exterior wash', category: 'Wash', durationMinutes: 30, bufferAfterMinutes: 10, priceMinor: 2500, paymentMode: 'PAY_ON_ARRIVAL', minNoticeMinutes: 30, cancelCutoffMinutes: 60, intakeFields: vehicleFields, sortOrder: 0 },
      links: [...linksTo(BAYS, 'bay'), ...linksTo(TECHS, 'technician')],
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Full detail',
        category: 'Detailing',
        description: 'Interior and exterior detail, clay bar and wax.',
        durationMinutes: 180,
        bufferAfterMinutes: 15,
        priceMinor: 18000,
        paymentMode: 'DEPOSIT',
        depositMinor: 5000,
        cancelCutoffMinutes: 1440,
        intakeFields: vehicleFields,
        sortOrder: 1,
      },
      links: [...linksTo(BAYS, 'bay'), ...linksTo(['Ray Johnson'], 'technician')],
    },
    {
      service: { model: 'TIME_SLOT', name: 'Oil change', category: 'Service', durationMinutes: 45, bufferAfterMinutes: 15, priceMinor: 6500, paymentMode: 'PAY_ON_ARRIVAL', cancelCutoffMinutes: 240, intakeFields: vehicleFields, sortOrder: 2 },
      links: [...linksTo(BAYS, 'bay'), ...linksTo(['Dana Kowalski'], 'technician')],
    },
  ],
};

const eventFields = [
  { key: 'event_type', label: 'Type of event', type: 'select' as const, options: ['Private party', 'Corporate', 'Wedding', 'Other'], required: true },
  { key: 'guest_count', label: 'Expected guests', type: 'number' as const, required: true },
];
const events: IndustryTemplate = {
  industry: 'events',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Events / venues / photography',
  description: 'Venue hire by the hour with deposits and an approval workflow, plus photography packages.',
  businessHours: [{ weekdays: ALL, startTime: '10:00', endTime: '23:00' }],
  resources: [
    { resource: { type: 'VENUE', name: 'Rooftop Terrace', capacity: 120 } },
    { resource: { type: 'VENUE', name: 'Garden Room', capacity: 60 } },
    staff('Lena Fischer', 'Event photographer'),
  ],
  services: [
    {
      service: {
        model: 'RESOURCE_WINDOW',
        name: 'Rooftop Terrace hire',
        category: 'Venues',
        durationMinutes: 60,
        maxDurationMinutes: 720,
        slotIntervalMinutes: 60,
        bufferBeforeMinutes: 60,
        bufferAfterMinutes: 60,
        priceMinor: 30000,
        priceUnit: 'PER_UNIT_TIME',
        paymentMode: 'DEPOSIT',
        depositPercent: 30,
        requiresApproval: true,
        minNoticeMinutes: 4320,
        maxDaysAhead: 365,
        cancelCutoffMinutes: 10080,
        intakeFields: eventFields,
        sortOrder: 0,
      },
      links: linksTo(['Rooftop Terrace'], 'primary'),
    },
    {
      service: {
        model: 'RESOURCE_WINDOW',
        name: 'Garden Room hire',
        category: 'Venues',
        durationMinutes: 60,
        maxDurationMinutes: 720,
        slotIntervalMinutes: 60,
        bufferBeforeMinutes: 30,
        bufferAfterMinutes: 60,
        priceMinor: 18000,
        priceUnit: 'PER_UNIT_TIME',
        paymentMode: 'DEPOSIT',
        depositPercent: 30,
        requiresApproval: true,
        minNoticeMinutes: 4320,
        maxDaysAhead: 365,
        cancelCutoffMinutes: 10080,
        intakeFields: eventFields,
        sortOrder: 1,
      },
      links: linksTo(['Garden Room'], 'primary'),
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Event photography (2 h)',
        category: 'Photography',
        durationMinutes: 120,
        bufferBeforeMinutes: 30,
        bufferAfterMinutes: 30,
        slotIntervalMinutes: 30,
        priceMinor: 45000,
        paymentMode: 'DEPOSIT',
        depositPercent: 25,
        requiresApproval: true,
        minNoticeMinutes: 4320,
        maxDaysAhead: 365,
        cancelCutoffMinutes: 4320,
        sortOrder: 2,
      },
      links: linksTo(['Lena Fischer'], 'photographer'),
    },
  ],
};

const AGENTS = ['Carla Diaz', 'Ben Wu'];
const viewingFields = [{ key: 'mortgage_status', label: 'Mortgage / finance status', type: 'select' as const, options: ['Cash buyer', 'Pre-approved', 'Not yet', 'Renting'], required: true }];
const real_estate: IndustryTemplate = {
  industry: 'real_estate',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Real estate / property tours',
  description: 'Property viewings with an agent and a unit, showing buffers for travel, and agent approval before the address is shared.',
  businessHours: [{ weekdays: [1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '18:00' }],
  resources: [
    staff('Carla Diaz', 'Sales agent'),
    staff('Ben Wu', 'Lettings agent'),
    { resource: { type: 'UNIT', name: 'Apartment 4B (Elm Street)', attributes: { bedrooms: 2 } } },
    { resource: { type: 'UNIT', name: 'Townhouse (Oak Avenue)', attributes: { bedrooms: 3 } } },
  ],
  services: [
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Viewing: Apartment 4B',
        category: 'Viewings',
        description: 'Two-bedroom apartment. The exact address is shared once your viewing is confirmed.',
        durationMinutes: 30,
        bufferBeforeMinutes: 15,
        bufferAfterMinutes: 15,
        slotIntervalMinutes: 30,
        priceMinor: 0,
        paymentMode: 'FREE',
        requiresApproval: true,
        minNoticeMinutes: 720,
        maxDaysAhead: 30,
        cancelCutoffMinutes: 120,
        intakeFields: viewingFields,
        sortOrder: 0,
      },
      links: [...linksTo(AGENTS, 'agent'), ...linksTo(['Apartment 4B (Elm Street)'], 'property')],
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Viewing: Townhouse',
        category: 'Viewings',
        description: 'Three-bedroom townhouse with garden. The exact address is shared once your viewing is confirmed.',
        durationMinutes: 45,
        bufferBeforeMinutes: 15,
        bufferAfterMinutes: 15,
        slotIntervalMinutes: 30,
        priceMinor: 0,
        paymentMode: 'FREE',
        requiresApproval: true,
        minNoticeMinutes: 720,
        maxDaysAhead: 30,
        cancelCutoffMinutes: 120,
        intakeFields: viewingFields,
        sortOrder: 1,
      },
      links: [...linksTo(['Carla Diaz'], 'agent'), ...linksTo(['Townhouse (Oak Avenue)'], 'property')],
    },
  ],
};

const DESKS = ['Desk 1', 'Desk 2', 'Desk 3'];
const government: IndustryTemplate = {
  industry: 'government',
  version: INDUSTRY_TEMPLATE_VERSION,
  label: 'Government / consular services',
  description: 'Appointment slots at a service desk, with reference numbers captured up front and staff approval where eligibility must be checked.',
  businessHours: [{ weekdays: WEEKDAYS, startTime: '08:30', endTime: '16:30' }],
  resources: DESKS.map((name, i) => ({ resource: { type: 'DESK' as const, name, sortOrder: i } })),
  services: [
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Passport application',
        category: 'Passports',
        durationMinutes: 20,
        bufferAfterMinutes: 5,
        slotIntervalMinutes: 20,
        priceMinor: 0,
        paymentMode: 'FREE',
        minNoticeMinutes: 1440,
        maxDaysAhead: 60,
        cancelCutoffMinutes: 1440,
        intakeFields: [{ key: 'application_type', label: 'Application type', type: 'select', options: ['First adult passport', 'Child passport', 'Replacement'], required: true }],
        sortOrder: 0,
      },
      links: linksTo(DESKS, 'desk'),
    },
    {
      service: { model: 'TIME_SLOT', name: 'Document certification', category: 'Documents', durationMinutes: 15, slotIntervalMinutes: 15, priceMinor: 0, paymentMode: 'FREE', minNoticeMinutes: 240, maxDaysAhead: 60, cancelCutoffMinutes: 240, sortOrder: 1 },
      links: linksTo(DESKS, 'desk'),
    },
    {
      service: {
        model: 'TIME_SLOT',
        name: 'Visa interview',
        category: 'Visas',
        description: 'Requests are checked for eligibility before they are confirmed.',
        durationMinutes: 30,
        bufferAfterMinutes: 10,
        slotIntervalMinutes: 30,
        priceMinor: 0,
        paymentMode: 'FREE',
        requiresApproval: true,
        minNoticeMinutes: 2880,
        maxDaysAhead: 90,
        cancelCutoffMinutes: 1440,
        intakeFields: [{ key: 'application_reference', label: 'Application reference number', type: 'text', required: true }],
        sortOrder: 2,
      },
      links: linksTo(['Desk 1'], 'desk'),
    },
  ],
};

export const INDUSTRY_TEMPLATES: Record<Industry, IndustryTemplate> = {
  restaurant,
  salon,
  medical,
  consulting,
  education,
  fitness,
  hotel,
  rental,
  auto,
  events,
  real_estate,
  government,
};

export function industryTemplate(industry: Industry): IndustryTemplate {
  return INDUSTRY_TEMPLATES[industry];
}

/** Distinct booking models a template uses (restaurant -> TABLE_PARTY). */
export function templateModels(t: IndustryTemplate): (ServiceModel | 'TABLE_PARTY')[] {
  if (t.tableTemplate) return ['TABLE_PARTY'];
  return [...new Set(t.services.map((s) => s.service.model))];
}

/** Summary for GET /v1/admin/industry-templates. */
export function industryTemplateSummaries() {
  return INDUSTRIES.map((key) => {
    const t = INDUSTRY_TEMPLATES[key];
    return {
      industry: t.industry,
      version: t.version,
      label: t.label,
      description: t.description,
      models: templateModels(t),
      tableTemplate: t.tableTemplate ?? null,
      businessHours: t.businessHours,
      resources: t.resources.map((r) => ({ name: r.resource.name, type: r.resource.type })),
      services: t.services.map((s) => ({
        name: s.service.name,
        model: s.service.model,
        durationMinutes: s.service.durationMinutes,
        priceMinor: s.service.priceMinor ?? 0,
        priceUnit: s.service.priceUnit ?? 'FLAT',
        paymentMode: s.service.paymentMode ?? 'PAY_ON_ARRIVAL',
        requiresApproval: s.service.requiresApproval ?? false,
        roles: [...new Set(s.links.map((l) => l.role))],
        sessionsPerWeek: (s.sessions ?? []).reduce((n, r) => n + r.weekdays.length * r.times.length, 0),
      })),
    };
  });
}

/* ---------- onboarding (spec §3) ---------- */

const RESERVED_SLUGS = ['admin', 'api', 'app', 'dashboard', 'dev', 'docs', 'login', 'logout', 'manage', 'sim', 'signup', 'support', 'widget', 'www', 'v1'];

/** URL-safe slug from a business name ("Luxe Hair & Co." -> "luxe-hair-co"). Reserved words get a suffix. */
export function slugify(name: string): string {
  const base =
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/g, '') || 'business';
  return RESERVED_SLUGS.includes(base) ? `${base}-co` : base;
}

/** POST /v1/auth/signup. Password policy: ../password.ts (the email, name and business name may not make up the password). */
export const signupSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  industry: z.enum(INDUSTRIES),
  timeZone: z.string().min(3).max(64),
  currency: z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code like USD'),
  ownerName: z.string().trim().min(1).max(120),
  email: z.email().max(254),
  password: newPasswordSchema,
  /** Plan picked on the pricing page: starts at once (free trial when the plan has one). Ignored if not offered. */
  planId: z.string().min(1).max(64).optional(),
}).superRefine((v, ctx) => refineNewPassword(v.password, ctx, ['password'], [v.email, v.ownerName, v.businessName]));
export type SignupInput = z.infer<typeof signupSchema>;
