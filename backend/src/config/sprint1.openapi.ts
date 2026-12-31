import type { OpenAPIObject } from '@nestjs/swagger';

// ED-112: borrador de contrato S1; no registra rutas HTTP.
// Revisar con responsables de ED-106/113/114/115/116/117 y frontend.
// camelCase en JSON, fechas ISO 8601, estados del dominio en espaÃ±ol.
// orgId y actor se obtienen del contexto autenticado, nunca del body.
type Schemas = NonNullable<NonNullable<OpenAPIObject['components']>['schemas']>;
type Paths = OpenAPIObject['paths'];
type Operation = NonNullable<NonNullable<Paths[string]>['get']>;
type Query = 'page' | 'pageSize' | 'q' | 'buildingId' | 'unitId';

type Options = {
  code: number;
  response: string;
  roles: string;
  body?: string;
  query?: Query[];
  requiredQuery?: Query[];
  extraErrors?: number[];
  excludeErrors?: number[];
  implemented?: boolean;
  notes?: string;
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const schemaFor = (name: string) => name.endsWith('[]')
  ? { type: 'array' as const, items: ref(name.slice(0, -2)) }
  : ref(name);

function operation(path: string, operationId: string, tag: string,
  summary: string, options: Options): Operation {
  const parameters: NonNullable<Operation['parameters']> = [];
  for (const match of path.matchAll(/\{([^}]+)\}/g)) {
    parameters.push({ name: match[1], in: 'path', required: true,
      schema: { type: 'string', format: 'uuid' } });
  }
  for (const name of options.query ?? []) {
    const schema = name === 'page' || name === 'pageSize'
      ? { type: 'integer' as const, minimum: 1, ...(name === 'pageSize' ? { maximum: 100 } : {}) }
      : { type: 'string' as const, ...(name.endsWith('Id') ? { format: 'uuid' } : {}) };
    const required = (options.requiredQuery ?? []).includes(name);
    parameters.push({ name, in: 'query', required, schema });
  }
  const responses: Operation['responses'] = {
    [options.code]: { description: 'OperaciÃ³n exitosa',
      content: { 'application/json': { schema: schemaFor(options.response) } } },
  };
  const errors: Record<number, string> = {
    400: 'Solicitud invÃ¡lida', 401: 'Sin autenticaciÃ³n vÃ¡lida',
    403: 'Sin autorizaciÃ³n', 404: 'Recurso no encontrado o no accesible',
    409: 'Conflicto de estado o integridad',
  };
  for (const code of [400, 401, 403, 404, ...(options.extraErrors ?? [])].filter(
    (code) => !options.excludeErrors?.includes(code),
  )) {
    responses[code] = { description: errors[code],
      content: { 'application/json': { schema: ref('ApiError') } } };
  }
  return {
    operationId, tags: [tag], summary,
    description: options.implemented
      ? `Implementado — Roles: ${options.roles}. ${options.notes ?? ''}`
      : `BORRADOR — Roles previstos: ${options.roles}. ${options.notes ?? ''}`,
    security: [{ bearer: [] }], parameters, responses,
    ...(options.body ? { requestBody: { required: options.body !== 'SessionRequest',
      content: { 'application/json': { schema: ref(options.body) } } } } : {}),
  };
}

const schemas: Schemas = {
  ApiError: { type: 'object', required: ["statusCode", "message"], properties: {
    statusCode: {"type": "integer"},
    message: {"oneOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]},
    code: {"type": "string"},
    usedAt: {"type": "string", "format": "date-time"},
    validatedByStaffId: {"type": "string", "format": "uuid"},
  } },
  SessionRequest: { type: 'object', properties: {
    buildingId: {"type": "string", "format": "uuid"},
  } },
  Session: { type: 'object', required: ["accountId", "personId", "orgId", "appRoles", "buildingIds", "activeBuildingId"], properties: {
    accountId: {"type": "string", "format": "uuid"},
    personId: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    appRoles: {"type": "array", "items": {"type": "string", "enum": ["admin", "porter", "resident"]}},
    buildingIds: {"type": "array", "items": {"type": "string", "format": "uuid"}},
    activeBuildingId: {"type": "string", "format": "uuid", "nullable": true},
  } },
  Tower: { type: 'object', required: ["id", "buildingId", "name", "isActive"], properties: {
    id: {"type": "string", "format": "uuid"},
    buildingId: {"type": "string", "format": "uuid"},
    name: {"type": "string", "minLength": 1},
    isActive: {"type": "boolean"},
  } },
  TowerCreate: { type: 'object', required: ["name"], properties: {
    name: {"type": "string", "minLength": 1},
  } },
  Building: { type: 'object', required: ["id", "orgId", "name", "address", "isActive"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    name: {"type": "string", "minLength": 1},
    address: {"type": "string", "minLength": 1},
    isActive: {"type": "boolean"},
  } },
  BuildingCreate: { type: 'object', required: ["name", "address"], properties: {
    name: {"type": "string", "minLength": 1},
    address: {"type": "string", "minLength": 1},
    towers: {"type": "array", "items": {"type": "string", "minLength": 1}},
  } },
  BuildingUpdate: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: {"type": "string", "minLength": 1},
      address: {"type": "string", "minLength": 1},
    }
  },
  Unit: { type: 'object', required: ["id", "orgId", "buildingId", "towerId", "code", "isActive"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    buildingId: {"type": "string", "format": "uuid"},
    towerId: {"type": "string", "format": "uuid", "nullable": true},
    code: {"type": "string", "minLength": 1},
    isActive: {"type": "boolean"},
  } },
  MyUnit: { type: 'object', required: ["id", "code", "buildingId", "buildingName", "towerName"], properties: {
    id: {"type": "string", "format": "uuid"},
    code: {"type": "string", "minLength": 1},
    buildingId: {"type": "string", "format": "uuid"},
    buildingName: {"type": "string", "minLength": 1},
    towerName: {"type": "string", "nullable": true},
  } },
  UnitCreate: { type: 'object', required: ["buildingId", "code"], properties: {
    buildingId: {"type": "string", "format": "uuid"},
    towerId: {"type": "string", "format": "uuid", "nullable": true},
    code: {"type": "string", "minLength": 1},
  } },
  UnitUpdate: {
    type: 'object',
    additionalProperties: false,
    properties: {
      code: {"type": "string", "minLength": 1},
      isActive: {"type": "boolean"},
    }
  },
  Person: { type: 'object', required: ["id", "orgId", "fullName", "email", "phone", "isActive"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    fullName: {"type": "string", "minLength": 1},
    email: {"type": "string", "format": "email", "nullable": true},
    phone: {"type": "string", "nullable": true},
    isActive: {"type": "boolean"},
  } },
  PersonCreate: { type: 'object', additionalProperties: false, required: ["fullName"], properties: {
    fullName: {"type": "string", "minLength": 1},
    email: {"type": "string", "format": "email", "nullable": true},
    phone: {"type": "string", "nullable": true},
  } },
  PersonUpdate: { type: 'object', additionalProperties: false, properties: {
    fullName: {"type": "string", "minLength": 1},
    email: {"type": "string", "format": "email", "nullable": true},
    phone: {"type": "string", "nullable": true},
    isActive: {"type": "boolean"},
  } },
  Membership: {
    type: 'object',
    required: [
      "id",
      "orgId",
      "buildingId",
      "unitId",
      "personId",
      "personName",
      "role",
      "validFrom",
      "validTo"
    ],
    properties: {
      id: {"type": "string", "format": "uuid"},
      orgId: {"type": "string", "format": "uuid"},
      buildingId: {"type": "string", "format": "uuid"},
      unitId: {"type": "string", "format": "uuid"},
      personId: {"type": "string", "format": "uuid"},
      personName: {"type": "string"},
      role: {"type": "string", "enum": ["owner", "tenant"]},
      validFrom: {"type": "string", "format": "date"},
      validTo: {"type": "string", "format": "date", "nullable": true},
    }
  },
  MembershipCreate: {
    type: 'object',
    additionalProperties: false,
    required: ["personId", "role", "validFrom"],
    properties: {
      personId: {"type": "string", "format": "uuid"},
      role: {"type": "string", "enum": ["owner", "tenant"]},
      validFrom: {"type": "string", "format": "date"},
      validTo: {"type": "string", "format": "date", "nullable": true},
    }
  },

  MembershipUpdate: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      validFrom: {"type": "string", "format": "date"},
      validTo: {"type": "string", "format": "date", "nullable": true},
    }
  },
  Staff: {
    type: 'object',
    required: [
      "id",
      "orgId",
      "buildingId",
      "personId",
      "personName",
      "position",
      "isActive"
    ],
    properties: {
      id: {"type": "string", "format": "uuid"},
      orgId: {"type": "string", "format": "uuid"},
      buildingId: {"type": "string", "format": "uuid"},
      personId: {"type": "string", "format": "uuid"},
      personName: {"type": "string"},
      position: {"type": "string", "minLength": 1},
      isActive: {"type": "boolean"},
    }
  },
  StaffCreate: { type: 'object', additionalProperties: false, required: ["buildingId", "personId", "position"], properties: {
    buildingId: {"type": "string", "format": "uuid"},
    personId: {"type": "string", "format": "uuid"},
    position: {"type": "string", "minLength": 1},
  } },
  StaffUpdate: { type: 'object', additionalProperties: false, properties: {
    position: {"type": "string", "minLength": 1},
    isActive: {"type": "boolean"},
  } },
  Shift: { type: 'object', required: ["id", "orgId", "buildingId", "staffId", "startsAt", "endsAt"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    buildingId: {"type": "string", "format": "uuid"},
    staffId: {"type": "string", "format": "uuid"},
    startsAt: {"type": "string", "format": "date-time"},
    endsAt: {"type": "string", "format": "date-time"},
  } },
  ShiftCreate: { type: 'object', additionalProperties: false, required: ["startsAt", "endsAt"], properties: {
    startsAt: {"type": "string", "format": "date-time"},
    endsAt: {"type": "string", "format": "date-time"},
  } },
  ShiftUpdate: { type: 'object', additionalProperties: false, properties: {
    startsAt: {"type": "string", "format": "date-time"},
    endsAt: {"type": "string", "format": "date-time"},
  } },
  PassWindowInput: { type: 'object', properties: {
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
  }, description: "Límites opcionales del pase; cada límite omitido se hereda de la visita." },
  VisitOccurrenceInput: { type: 'object', required: ["validFrom", "validTo"], properties: {
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
    passWindow: {"$ref": "#/components/schemas/PassWindowInput"},
  } },
  RecurrenceInput: { type: 'object', required: ["occurrences"], properties: {
    occurrences: {"type": "array", "minItems": 1, "maxItems": 31, "items": {"$ref": "#/components/schemas/VisitOccurrenceInput"}},
  } },
  VisitCreateSimple: { type: 'object', required: ["unitId", "visitorName", "reason", "validFrom", "validTo"], properties: {
    unitId: {"type": "string", "format": "uuid"},
    visitorName: {"type": "string", "minLength": 1},
    reason: {"type": "string", "minLength": 1},
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
    passWindow: {"$ref": "#/components/schemas/PassWindowInput"},
  }, not: { type: 'object', required: ["recurrence"] } },
  VisitCreateRecurrent: { type: 'object', required: ["unitId", "visitorName", "reason", "recurrence"], properties: {
    unitId: {"type": "string", "format": "uuid"},
    visitorName: {"type": "string", "minLength": 1},
    reason: {"type": "string", "minLength": 1},
    recurrence: {"$ref": "#/components/schemas/RecurrenceInput"},
  } },
  VisitCreate: { oneOf: [
    {"$ref": "#/components/schemas/VisitCreateSimple"},
    {"$ref": "#/components/schemas/VisitCreateRecurrent"},
  ] },
  CanonicalPassWindow: { type: 'object', required: ["validFrom", "validTo"], properties: {
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
  } },
  CanonicalRecurrence: { type: 'object', nullable: true, required: ["validFrom", "validTo", "passWindow"], properties: {
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
    passWindow: {"$ref": "#/components/schemas/CanonicalPassWindow"},
  } },
  Visit: { type: 'object', required: ["id", "orgId", "buildingId", "unitId", "authorizedByPersonId", "visitorName", "reason", "validFrom", "validTo", "recurrence", "status"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    buildingId: {"type": "string", "format": "uuid"},
    unitId: {"type": "string", "format": "uuid"},
    authorizedByPersonId: {"type": "string", "format": "uuid"},
    visitorName: {"type": "string", "minLength": 1},
    reason: {"type": "string", "minLength": 1},
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
    recurrence: {"$ref": "#/components/schemas/CanonicalRecurrence"},
    status: {"type": "string", "enum": ["programada", "en_curso", "finalizada", "vencida", "cancelada"]},
  } },
  Pass: { type: 'object', required: ["id", "orgId", "buildingId", "unitId", "visitId", "validFrom", "validTo", "usedAt", "status"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    buildingId: {"type": "string", "format": "uuid"},
    unitId: {"type": "string", "format": "uuid"},
    visitId: {"type": "string", "format": "uuid"},
    validFrom: {"type": "string", "format": "date-time"},
    validTo: {"type": "string", "format": "date-time"},
    usedAt: {"type": "string", "format": "date-time", "nullable": true},
    status: {"type": "string", "enum": ["emitido", "usado", "vencido", "revocado"]},
  } },
  PassPresentation: { type: 'object', required: ["pass", "qrToken", "manualCode"], properties: {
    pass: {"$ref": "#/components/schemas/Pass"},
    qrToken: {"type": "string", "description": "Token firmado; solo para titular autorizado, nunca en auditorÃ­a."},
    manualCode: {"type": "string", "pattern": "^[0-9]{6}$"},
  } },
  VisitCreated: { type: 'object', required: ["items"], properties: {
    items: {"type": "array", "items": {"type": "object", "required": ["visit", "presentation"], "properties": {
      visit: {"$ref": "#/components/schemas/Visit"},
      presentation: {"$ref": "#/components/schemas/PassPresentation"},
    }}},
  } },
  AccessEvent: { type: 'object', required: ["id", "orgId", "buildingId", "unitId", "passId", "staffId", "direction", "occurredAt", "closedAt"], properties: {
    id: {"type": "string", "format": "uuid"},
    orgId: {"type": "string", "format": "uuid"},
    buildingId: {"type": "string", "format": "uuid"},
    unitId: {"type": "string", "format": "uuid"},
    passId: {"type": "string", "format": "uuid"},
    staffId: {"type": "string", "format": "uuid"},
    direction: {"type": "string", "enum": ["in", "out"]},
    occurredAt: {"type": "string", "format": "date-time"},
    closedAt: {"type": "string", "format": "date-time", "nullable": true},
  } },
  CheckInRequest: {"oneOf": [{"type": "object", "properties": {"buildingId": {"type": "string", "format": "uuid"}, "unitId": {"type": "string", "format": "uuid"}, "qrToken": {"type": "string", "minLength": 1}}, "required": ["buildingId", "unitId", "qrToken"], "additionalProperties": false}, {"type": "object", "properties": {"buildingId": {"type": "string", "format": "uuid"}, "unitId": {"type": "string", "format": "uuid"}, "manualCode": {"type": "string", "pattern": "^[0-9]{6}$"}}, "required": ["buildingId", "unitId", "manualCode"], "additionalProperties": false}]},
  CheckOutResult: { type: 'object', required: ["entry", "exit"], properties: {
    entry: {"$ref": "#/components/schemas/AccessEvent"},
    exit: {"$ref": "#/components/schemas/AccessEvent"},
  } },
  InsideVisitor: { type: 'object', required: ["entry", "visitorName"], properties: {
    entry: {"$ref": "#/components/schemas/AccessEvent"},
    visitorName: {"type": "string", "minLength": 1},
  } },
  PorteriaBoard: { type: 'object', required: ["buildingId", "expected", "inside", "expectedCount", "insideCount"], properties: {
    buildingId: {"type": "string", "format": "uuid"},
    expected: {"type": "array", "items": {"$ref": "#/components/schemas/Visit"}},
    inside: {"type": "array", "items": {"$ref": "#/components/schemas/InsideVisitor"}},
    expectedCount: {"type": "integer", "minimum": 0},
    insideCount: {"type": "integer", "minimum": 0},
  } },
  BuildingPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Building"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1},
    total: {"type": "integer", "minimum": 0},
  } },
  UnitPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Unit"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1},
    total: {"type": "integer", "minimum": 0},
  } },
  PersonPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Person"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1},
    total: {"type": "integer", "minimum": 0},
  } },
  MembershipPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Membership"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1},
    total: {"type": "integer", "minimum": 0},
  } },
  StaffPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Staff"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1},
    total: {"type": "integer", "minimum": 0},
  } },
  ShiftPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Shift"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1},
    total: {"type": "integer", "minimum": 0},
  } },
  VisitPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Visit"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1, "maximum": 100},
    total: {"type": "integer", "minimum": 0},
  } },
  PassPage: { type: 'object', required: ["items", "page", "pageSize", "total"], properties: {
    items: {"type": "array", "items": {"$ref": "#/components/schemas/Pass"}},
    page: {"type": "integer", "minimum": 1},
    pageSize: {"type": "integer", "minimum": 1, "maximum": 100},
    total: {"type": "integer", "minimum": 0},
  } },
};

const paths: Paths = {
  "/auth/session": {
    post: operation("/auth/session", "resolveSession", "Auth", "Resolver sesiÃ³n y Ã¡mbito", {"code": 200, "response": "Session", "roles": "authenticated", "body": "SessionRequest", "notes": "JWT obtenido mediante Supabase Auth. SelecciÃ³n de edificio y forma de sesiÃ³n pendientes de ED-113; no recibe contraseÃ±a."}),
  },
  "/buildings": {
    get: operation("/buildings", "listBuilding", "Buildings", "Listar Buildings", {"code": 200, "response": "BuildingPage", "roles": "admin", "query": ["page", "pageSize", "q"]}),
    post: operation("/buildings", "createBuilding", "Buildings", "Crear Building", {"code": 201, "response": "Building", "roles": "admin", "body": "BuildingCreate", "extraErrors": [409]}),
  },
  "/buildings/{id}": {
    get: operation("/buildings/{id}", "getBuilding", "Buildings", "Consultar Building", {"code": 200, "response": "Building", "roles": "admin"}),
    patch: operation("/buildings/{id}", "updateBuilding", "Buildings", "Editar Building", {"code": 200, "response": "Building", "roles": "admin", "body": "BuildingUpdate", "extraErrors": [409]}),
  },
  "/units": {
    get: operation("/units", "listUnit", "Units", "Listar Units", {
      "code": 200,
      "response": "UnitPage",
      "roles": "admin, porter",
      "query": ["page", "pageSize", "q", "buildingId"],
      "notes": "Porteria solo consulta unidades de los edificios en los que tiene un turno vigente."
    }),
    post: operation("/units", "createUnit", "Units", "Crear Unit", {
      "code": 201,
      "response": "Unit",
      "roles": "admin",
      "body": "UnitCreate",
      "extraErrors": [409]
    }),
  },
  "/units/{id}": {
    get: operation("/units/{id}", "getUnit", "Units", "Consultar Unit", {
      "code": 200,
      "response": "Unit",
      "roles": "admin, porter",
      "notes": "Porteria requiere un turno vigente en el edificio correspondiente."
    }),
    patch: operation("/units/{id}", "updateUnit", "Units", "Editar o desactivar Unit", {
      "code": 200,
      "response": "Unit",
      "roles": "admin",
      "body": "UnitUpdate",
      "extraErrors": [409]
    }),
  },
  "/people": {
    get: operation("/people", "listPerson", "People", "Listar People", {"code": 200, "response": "PersonPage", "roles": "admin", "query": ["page", "pageSize", "q", "buildingId"]}),
    post: operation("/people", "createPerson", "People", "Crear Person", {"code": 201, "response": "Person", "roles": "admin", "body": "PersonCreate", "extraErrors": [409]}),
  },
  "/people/{id}": {
    get: operation("/people/{id}", "getPerson", "People", "Consultar Person", {"code": 200, "response": "Person", "roles": "admin"}),
    patch: operation("/people/{id}", "updatePerson", "People", "Editar o desactivar Person", {"code": 200, "response": "Person", "roles": "admin", "body": "PersonUpdate", "extraErrors": [409]}),
  },
  "/staff": {
    get: operation("/staff", "listStaff", "Staff", "Listar Staff", {"code": 200, "response": "StaffPage", "roles": "admin", "query": ["page", "pageSize", "q", "buildingId"]}),
    post: operation("/staff", "createStaff", "Staff", "Crear Staff", {"code": 201, "response": "Staff", "roles": "admin", "body": "StaffCreate", "extraErrors": [409]}),
  },
  "/staff/{id}": {
    get: operation("/staff/{id}", "getStaff", "Staff", "Consultar Staff", {"code": 200, "response": "Staff", "roles": "admin"}),
    patch: operation("/staff/{id}", "updateStaff", "Staff", "Editar o desactivar Staff", {"code": 200, "response": "Staff", "roles": "admin", "body": "StaffUpdate", "extraErrors": [409]}),
  },
  "/buildings/{id}/towers": {
    get: operation("/buildings/{id}/towers", "listTowers", "Buildings", "Listar torres", {"code": 200, "response": "Tower[]", "roles": "admin", "notes": "Ruta propuesta para selector de unidades."}),
    post: operation("/buildings/{id}/towers", "createTower", "Buildings", "Crear torre", {"code": 201, "response": "Tower", "roles": "admin", "body": "TowerCreate", "extraErrors": [409], "notes": "Ruta propuesta para gestiÃ³n de torres."}),
  },
  "/units/{id}/memberships": {
    get: operation("/units/{id}/memberships", "listMemberships", "Memberships", "Consultar membresÃ­as", {"code": 200, "response": "MembershipPage", "roles": "admin", "query": ["page", "pageSize"]}),
    post: operation("/units/{id}/memberships", "createMembership", "Memberships", "Crear membresÃ­a", {"code": 201, "response": "Membership", "roles": "admin", "body": "MembershipCreate", "extraErrors": [409]}),
  },
  "/units/{id}/memberships/{membershipId}": {
    patch: operation(
      "/units/{id}/memberships/{membershipId}",
      "updateMembership",
      "Memberships",
      "Modificar las fechas de vigencia",
      {
        "code": 200,
        "response": "Membership",
        "roles": "admin",
        "body": "MembershipUpdate",
        "extraErrors": [409],
        "notes": "Permite corregir el inicio, cerrar, reducir o extender la vigencia sin superponer otras membresias de la misma persona en la misma unidad, independientemente del rol. Conserva el historial."
      }
    ),
  },
  "/staff/{id}/shifts": {
    get: operation("/staff/{id}/shifts", "listShifts", "Staff", "Consultar turnos", {"code": 200, "response": "ShiftPage", "roles": "admin", "query": ["page", "pageSize"]}),
    post: operation("/staff/{id}/shifts", "createShift", "Staff", "Crear turno", {"code": 201, "response": "Shift", "roles": "admin", "body": "ShiftCreate", "extraErrors": [409]}),
  },
  "/staff/{id}/shifts/{shiftId}": {
    patch: operation("/staff/{id}/shifts/{shiftId}", "updateShift", "Staff", "Editar turno", {"code": 200, "response": "Shift", "roles": "admin", "body": "ShiftUpdate"}),
  },
  "/me/units": {
    get: operation("/me/units", "listMyUnits", "Me", "Listar mis unidades vigentes", {"code": 200, "response": "MyUnit[]", "roles": "resident", "excludeErrors": [400, 404], "implemented": true, "notes": "Unidades activas, en edificios activos, donde la persona tiene una membresía vigente hoy, ordenadas por edificio y código. Lista vacía si no tiene ninguna. El id es el unitId que pide POST /visits. towerName es null si la unidad no tiene torre activa."}),
  },
  "/visits": {
    get: operation("/visits", "listVisits", "Visits", "Consultar visitas propias", {"code": 200, "response": "VisitPage", "roles": "resident", "query": ["page", "pageSize", "unitId"]}),
    post: operation("/visits", "createVisit", "Visits", "Preautorizar visita", {"code": 201, "response": "VisitCreated", "roles": "resident", "body": "VisitCreate", "notes": "Emisión inicial en la misma operación; recurrencia: una visita independiente y un pase por ocurrencia. La respuesta agrupa cada par visit/presentation en items[]."}),
  },
  "/visits/{id}": {
    get: operation("/visits/{id}", "getVisit", "Visits", "Consultar visita", {"code": 200, "response": "Visit", "roles": "resident"}),
  },
  "/visits/{id}/cancel": {
    post: operation("/visits/{id}/cancel", "cancelVisit", "Visits", "Cancelar visita", {"code": 200, "response": "Visit", "roles": "resident, admin", "extraErrors": [409], "notes": "Solo visita programada; solo residente creador o admin de su organización (RN-30)."}),
  },
  // La emisión adicional queda fuera de S1 (spec §7-7).
  "/visits/{id}/passes": {
    get: operation("/visits/{id}/passes", "listPasses", "Passes", "Listar pases", {"code": 200, "response": "PassPage", "roles": "resident", "query": ["page", "pageSize"]}),
  },
  // No existe revocación individual (RN-31): se cancela la visita.
  "/visits/{id}/passes/{passId}": {
    get: operation("/visits/{id}/passes/{passId}", "getPassPresentation", "Passes", "Consultar QR de un pase vigente", {"code": 200, "response": "PassPresentation", "roles": "resident", "extraErrors": [409], "notes": "200 devuelve el mismo QR y código mientras el pase esté vigente; 404 si la visita o el pase no existe o no es accesible para el creador; 409 si está usado, revocado, vencido o aún no vigente. El nonce viaja solo dentro de qrToken, nunca como campo separado; no se exponen hashes."}),
  },
  "/access-events/check-in": {
    post: operation("/access-events/check-in", "checkIn", "Access", "Validar pase y registrar ingreso", {"code": 201, "response": "AccessEvent", "roles": "porter", "body": "CheckInRequest", "extraErrors": [409], "implemented": true, "notes": "QR o código manual, nunca ambos. buildingId/unitId se declaran y se contrastan con turno y pase; nunca se confía en ellos (RN-03, RN-13, RN-16). Consumo atómico de un solo uso (RN-11). Rechazos identificables en events; irreconocibles solo en log técnico sin PII (RN-18). Toda transición tiene actor explícito (RN-21)."}),
  },
  "/access-events/{id}/check-out": {
    post: operation("/access-events/{id}/check-out", "checkOut", "Access", "Cerrar acceso y registrar egreso", {"code": 200, "response": "CheckOutResult", "roles": "porter", "extraErrors": [409], "excludeErrors": [404], "implemented": true, "notes": "Recibe por path el id UUID de una entrada abierta, sin body. Cierra el ingreso y registra la salida con el staff actual (RN-16, RN-17), con actor y trazabilidad (RN-18, RN-21). ID inexistente, ajeno, de salida o ya cerrado y perdedor de concurrencia reciben el mismo 409 genérico; no hay 404. La lista fuera de día de ingresos en_curso con visitorName/ID es dependencia ED-110; un ID sembrado no certifica ese E2E."}),
  },
  "/porteria/board": {
    get: operation("/porteria/board", "getPorteriaBoard", "Porteria", "Consultar panel del dÃ­a", {"code": 200, "response": "PorteriaBoard", "roles": "porter", "query": ["buildingId"], "requiredQuery": ["buildingId"], "notes": "Edificio obligatorio y turno vigente. expected incluye visitas programadas del día local; inside incluye todos los ingresos abiertos, incluso de días anteriores."}),
  },
  "/porteria/visits/today": {
    get: operation("/porteria/visits/today", "getTodayVisits", "Porteria", "Precache de visitas del día", {"code": 200, "response": "Visit[]", "roles": "porter", "query": ["buildingId"], "requiredQuery": ["buildingId"], "implemented": true, "notes": "buildingId UUID obligatorio (400 si falta, es inválido o llega repetido). 403 uniforme fuera de ámbito o sin turno vigente (RN-03, RN-16), sin oráculo de existencia. El día se calcula en America/Argentina/Buenos_Aires con ediflow_private.local_day_range(), no UTC. Solo visitas que se superponen al día local del edificio autorizado, orden valid_from ASC, id ASC. Sin material de pases (QR, código manual, nonce, hashes) y sin escrituras."}),
  },
};

export const sprint1Document: OpenAPIObject = {
  openapi: '3.0.3',
  info: {
    title: 'EdiFlow API — Contrato S1',
    version: '0.1.0-draft',
    description: 'Documento S1 en borrador. El estado autoritativo se limita a las operaciones /access-events de ED-116, implementadas; las demás etiquetas no certifican implementación. El ámbito de acceso se valida en servidor.',
  },
  paths,
  components: {
    schemas,
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  },
};
