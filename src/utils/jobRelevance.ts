
import type {
  CareerArea,
  Job,
  JobRelevanceStatus,
} from "../types/job.js";

export interface JobRelevanceResult {
  status: JobRelevanceStatus;
  careerArea?: CareerArea;
  reasons: string[];
}

interface ClassificationRule {
  area: CareerArea;
  patterns: RegExp[];
  reason: string;
}

const EXCLUDED_PATTERNS: RegExp[] = [
  // Clinical and direct healthcare delivery
  /\b(nurse practitioner|registered nurse|licensed practical nurse)\b/i,
  /\b(physician|medical director|medical assistant|clinical pharmacist)\b/i,
  /\b(case manager|behavioral health|patient care|clinical care)\b/i,
  /\b(pharmacy technician|physical therapist|occupational therapist)\b/i,

  // Insurance processing and actuarial work
  /\b(claims adjuster|claims examiner|claims compliance)\b/i,
  /\b(payment integrity|medical billing|medical coding)\b/i,
  /\b(underwriter|actuarial analyst|actuary)\b/i,

  // Clearly unrelated administrative occupations
  /\b(executive assistant|administrative assistant)\b/i,
  /\b(payroll specialist|payroll analyst)\b/i,
  /\b(accountant|tax analyst|tax manager|financial controller)\b/i,
  /\b(director of accounting|director,?\s+accounting|accounting director)\b/i,
  /\b(legal counsel|corporate counsel|paralegal|legal operations)\b/i,
  /\b(physical security|workplace security|security guard)\b/i,
  /\b(people business partner|people strategy|total rewards)\b/i,
  /\b(mergers and acquisitions intern|finance operator intern)\b/i,
  /\b(compliance analyst|risk operations specialist|fraud operations specialist)\b/i,
];

const RULES: ClassificationRule[] = [
  {
    area: "ai-machine-learning",
    reason: "Artificial intelligence, machine learning, or applied research role.",
    patterns: [
      /\b(machine learning|ml engineer|ai engineer|artificial intelligence)\b/i,
      /\b(research engineer.*(ai|machine learning|agentic|model|evaluation))\b/i,
      /\b(agentic systems|deep learning|natural language processing)\b/i,
      /\b(computer vision|applied scientist|ai research)\b/i,
    ],
  },
  {
    area: "cybersecurity",
    reason: "Cybersecurity, product security, or information security role.",
    patterns: [
      /\b(security engineer|security architect|security analyst)\b/i,
      /\b(cybersecurity|information security|application security)\b/i,
      /\b(product security|platform security|security operations)\b/i,
      /\b(threat research|threat intelligence|security systems engineer)\b/i,
      /\b(security risk engineer|security assurance|security grc)\b/i,
      /\b(privacy.*engineer|engineer.*privacy)\b/i,
      /\b(security engineering|security platform)\b/i,
    ],
  },
  {
    area: "devops-cloud-infrastructure",
    reason: "Cloud, infrastructure, reliability, or production engineering role.",
    patterns: [
      /\b(devops|devsecops|site reliability|sre)\b/i,
      /\b(cloud infrastructure|infrastructure engineer|cloud architect)\b/i,
      /\b(platform operations engineer|production engineer)\b/i,
      /\b(forward deployed reliability engineer)\b/i,
      /\b(incident management engineer)\b/i,
      /\b(finops specialist.*production engineering)\b/i,
      /\b(database operations engineer)\b/i,
    ],
  },
  {
    area: "software-engineering",
    reason: "Software engineering, application development, or engineering leadership role.",
    patterns: [
      /\b(software|frontend|front-end|backend|back-end|full[- ]?stack|web|mobile|application)\s+(engineer|developer|architect)\b/i,
      /\b(engineer|developer)\b.*\b(software|frontend|front-end|backend|back-end|full[- ]?stack|platform)\b/i,
      /\b(software engineering|engineering manager|director of engineering)\b/i,
      /\b(vp of engineering|head of engineering|engineering leader)\b/i,
      /\b(principal engineer|staff engineer|distinguished engineer)\b/i,
      /\b(research engineer|growth engineer|design engineer)\b/i,
      /\b(forward deployed engineer|deployment engineer|migration engineer)\b/i,
      /\b(enterprise applications developer|enterprise applications engineer)\b/i,
      /\b(ios|android)\s+(developer|engineer)\b/i,
      /\b(platform engineer|systems software engineer)\b/i,
      /\b(developer experience engineer|developer productivity engineer)\b/i,
      /\b(enterprise ai engineer)\b/i,
      /\b(mixed reality developer|web design engineer)\b/i,
    ],
  },
  {
    area: "data-analytics",
    reason: "Data engineering, analytics, research, or business intelligence role.",
    patterns: [
      /\bdata engineer\b/i,
      /\banalytics engineer\b/i,
      /\banalytics engineering\b/i,
      /\bdata scientist\b/i,
      /\bdata science\b/i,
      /\bdata analyst\b/i,
      /\banalytics analyst\b/i,
      /\bbusiness intelligence\b/i,
      /\bdata architecture\b/i,
      /\bdata architect\b/i,
      /\bdata platform\b/i,
      /\banalytics manager\b/i,
      /\bdirector.*analytics\b/i,
      /\bdirector.*data\b/i,
    ],
  },
  {
    area: "design-ux",
    reason: "Product design, user experience, or digital interface design role.",
    patterns: [
      /\b(product designer|product design|director.*product design)\b/i,
      /\b(ux designer|ui designer|user experience designer)\b/i,
      /\b(user experience researcher|ux researcher)\b/i,
      /\b(design systems?|interaction designer)\b/i,
      /\b(visual designer|web designer|web design manager)\b/i,
      /\b(product design intern|senior web designer)\b/i,
    ],
  },
  {
    area: "quality-assurance",
    reason: "Software quality assurance or test automation role.",
    patterns: [
      /\b(quality assurance|qa engineer|test engineer)\b/i,
      /\b(automation test engineer|software tester)\b/i,
      /\b(test automation|software quality engineer)\b/i,
      /\b(quality engineering)\b/i,
    ],
  },
  {
    area: "product-operations",
    reason: "Product management, product strategy, or technical program management role.",
    patterns: [
      /\b(product manager|product management|group product manager)\b/i,
      /\b(director of product|director.*product)\b/i,
      /\b(product owner|product operations)\b/i,
      /\b(technical program manager|technical product manager)\b/i,
      /\b(product strategy|product lead|head of product)\b/i,
    ],
  },
  {
    area: "technical-support-customer-experience",
    reason: "Technical support, customer engineering, or technical implementation role.",
    patterns: [
      /\b(customer success engineer|support engineer)\b/i,
      /\b(assigned support engineer|support engineering manager)\b/i,
      /\b(technical support|technical account manager)\b/i,
      /\b(product support specialist|technical customer success)\b/i,
      /\b(technical education specialist|technical trainer)\b/i,
      /\b(professional services engineer)\b/i,
      /\b(implementation engineer|technical implementation)\b/i,
      /\b(customer experience systems|cx systems.*automation)\b/i,
    ],
  },
  {
    area: "sales-solutions-business-development",
    reason: "Technology solutions consulting, technical sales, or business development role.",
    patterns: [
      /\b(sales engineer|solutions engineer|solutions architect)\b/i,
      /\b(solutions consultant|solutions consulting)\b/i,
      /\b(customer success architect|forward deployed architect)\b/i,
      /\b(forward deployed enablement engineer)\b/i,
      /\b(global demo engineer|technical consultant)\b/i,
      /\b(professional services technical architect)\b/i,
      /\b(deployment strategist.*forward deployed)\b/i,
      /\b(business development representative|business development manager)\b/i,
      /\b(sales development representative|sales development manager)\b/i,
      /\b(partner development representative)\b/i,
      /\b(technical business development|technical account executive)\b/i,
      /\b(manager.*solutions consultants?)\b/i,
      /\b(manager.*solutions architects?)\b/i,
      /\b(manager.*technical consulting)\b/i,
      /\b(ai solutions strategist)\b/i,
    ],
  },
  {
    area: "marketing-growth-communications",
    reason: "Technology product marketing, developer relations, or technical communications role.",
    patterns: [
      /\b(product marketing|growth marketing|developer marketing)\b/i,
      /\b(developer relations|developer advocate|developer evangelist)\b/i,
      /\b(technical writer|technical writing)\b/i,
      /\b(technical communications|developer documentation)\b/i,
      /\b(technical education content|developer education)\b/i,
    ],
  },
  {
    area: "business-corporate-operations",
    reason: "Technology systems, enterprise applications, or technology-focused business operations role.",
    patterns: [
      /\b(business systems engineer|business systems analyst)\b/i,
      /\b(enterprise systems|enterprise applications)\b/i,
      /\b(people systems engineer|hris analyst)\b/i,
      /\b(revenue technology|revenue systems)\b/i,
      /\b(cx systems|customer experience systems)\b/i,
      /\b(process automation|business process automation)\b/i,
      /\b(technology operations|enterprise technology)\b/i,
      /\b(senior program manager.*(technology|ai|engineering|data))\b/i,
      /\b(financial systems|finance systems)\b/i,
      /\b(workday analyst|employee lifecycle data)\b/i,
    ],
  },
  {
    area: "it-technical-services",
    reason: "IT infrastructure, systems administration, networking, or technical services role.",
    patterns: [
      /\b(systems administrator|system administrator)\b/i,
      /\b(network engineer|network administrator)\b/i,
      /\b(it support|help desk|desktop support)\b/i,
      /\b(it specialist|it engineer|it administrator)\b/i,
      /\b(enterprise applications engineer)\b/i,
      /\b(systems engineer)\b/i,
      /\b(information technology)\b/i,
    ],
  },
  {
    area: "internships-early-career",
    reason: "Technology-focused internship or early-career role.",
    patterns: [
      /\b(software|engineering|developer|data|security|product|design|ux|qa|cloud|devops|it)\b.*\b(intern|internship|new grad|graduate)\b/i,
      /\b(intern|internship|new grad|graduate)\b.*\b(software|engineering|developer|data|security|product|design|ux|qa|cloud|devops|it)\b/i,
    ],
  },
];

// These titles have a sufficiently clear technology connection to remain
// discoverable even when the description uses limited technical language.
const DIRECT_REVIEW_PATTERNS: RegExp[] = [
  /\b(outcomes architect|journey architect|demo architect)\b/i,
  /\b(forward deployed)\b/i,
  /\b(deployment strategist)\b/i,
  /\b(technical consultant)\b/i,
  /\b(professional services.*(program|architect|manager))\b/i,
  /\b(technical recruiter|technical sourcer|engineering recruiter)\b/i,
  /\b(technical writer|developer education)\b/i,
  /\b(people analytics|workday analyst|employee lifecycle data)\b/i,
];

// These titles are broader. They need evidence of a technology, software,
// digital-product, data, or technical-services connection in the role.
const CONTEXTUAL_REVIEW_PATTERNS: RegExp[] = [
  /\baccount executive\b/i,
  /\b(business development|sales development)\b/i,
  /\b(customer success manager|customer success)\b/i,
  /\b(customer activation|customer experience strategy)\b/i,
  /\b(demo architect|solutions lead|solutions strategist)\b/i,
  /\b(partnerships manager|product partnerships|partner solutions)\b/i,
  /\bimplementation\b/i,
  /\b(program manager|program management)\b/i,
  /\boperations analyst\b/i,
  /\bservice transformation\b/i,
  /\b(product activation|product enablement)\b/i,
  /\b(sales strategy|revenue strategy|commercial operations)\b/i,
  /\b(strategy and operations|strategy & operations)\b/i,
  /\b(risk analyst|risk strategy)\b/i,
  /\b(business operations|corporate development)\b/i,
  /\b(brand designer|brand design|creative lead)\b/i,
];

// Context should describe the actual work or its technical environment.
// Broad company-description words alone are intentionally not sufficient.
const TECHNICAL_CONTEXT_PATTERNS: RegExp[] = [
  /\bsoftware engineering\b/i,
  /\bsoftware development\b/i,
  /\bsaas\b/i,
  /\bapi(s)?\b/i,
  /\bcloud infrastructure\b/i,
  /\bmachine learning\b/i,
  /\bdata engineering\b/i,
  /\bdeveloper platform\b/i,
  /\btechnical implementation\b/i,
  /\benterprise software\b/i,
  /\bsoftware platform\b/i,
  /\bapplication architecture\b/i,
  /\btechnical architecture\b/i,
  /\bproduct engineering\b/i,
  /\bdigital product\b/i,
  /\btechnology platform\b/i,
  /\bsoftware product\b/i,
  /\bworkflow automation\b/i,
  /\benterprise technology\b/i,
  /\btechnical solutions?\b/i,
  /\bsolutions engineering\b/i,
  /\bcloud services\b/i,
  /\bdata platform\b/i,
  /\bdeveloper tools?\b/i,
  /\bsoftware systems?\b/i,
  /\bproduct-led\b/i,
  /\btechnical products?\b/i,
  /\benterprise applications?\b/i,

  // Business-system configuration and software-platform work
  /\bplatform configuration\b/i,
  /\bconfiguration operations\b/i,
  /\bconfiguration capabilities\b/i,
  /\bjira tickets?\b/i,
  /\bplatform operations environment\b/i,
  /\bsoftware sales cycle\b/i,
  /\bplatform demonstrations?\b/i,
];

// These are deliberately narrower than general market-research titles.
// The role must be connected to a technology organization or research/data
// function rather than simply being market research at any employer.
const TECHNOLOGY_MARKET_RESEARCH_PATTERNS: RegExp[] = [
  /\btechnology organization\b/i,
  /\binsights and analytics\b/i,
  /\buser research\b/i,
  /\bdata science\b/i,
  /\banalytics\b/i,
];

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}

function result(
  status: JobRelevanceStatus,
  reasons: string[],
  careerArea?: CareerArea
): JobRelevanceResult {
  return { status, careerArea, reasons };
}

// Some ATS descriptions begin with a generic employer introduction.
// Prefer the role-specific section when a recognizable heading exists,
// so company boilerplate does not incorrectly make unrelated jobs relevant.
function getRoleDescription(description: string): string {
  const markers = [
    "about the role:",
    "about the role",
    "the role:",
    "job overview:",
    "position overview:",
  ];

  const lower = description.toLowerCase();

  for (const marker of markers) {
    const index = lower.indexOf(marker);

    if (index >= 0) {
      return description.slice(index + marker.length).trim();
    }
  }

  return description;
}

export function classifyJob(job: Job): JobRelevanceResult {
  const title = job.title.trim();
  const department = job.department?.trim() ?? "";
  const description = getRoleDescription(job.description?.trim() ?? "");

  const titleAndDepartment = `${title} ${department}`;
  const searchableText = `${title} ${department} ${description}`;

  // Explicit technology role families take priority over broad exclusions.
  for (const rule of RULES) {
    if (matchesAny(titleAndDepartment, rule.patterns)) {
      return result("relevant", [rule.reason], rule.area);
    }
  }

  // Market research qualifies when the role is explicitly embedded in
  // technology, user research, data science, or analytics work.
  const isMarketResearchRole =
    /\b(market researcher|market research)\b/i.test(titleAndDepartment);

  if (
    isMarketResearchRole &&
    matchesAny(searchableText, TECHNOLOGY_MARKET_RESEARCH_PATTERNS)
  ) {
    return result(
      "relevant",
      [
        "The role is part of a technology-focused research and analytics function, working alongside user research, data science, or analytics.",
      ],
      "data-analytics"
    );
  }

  // Operations engineering qualifies when the description confirms
  // hands-on development or implementation of technical solutions.
  const isOperationsEngineer = /\boperations engineer\b/i.test(title);

  const buildsTechnicalSolutions =
    /\b(builds?|develops?|designs?|tests?|implements?)\b/i.test(description) &&
    /\b(data and technical solutions|technical solutions|data solutions)\b/i.test(description);

  if (isOperationsEngineer && buildsTechnicalSolutions) {
    return result(
      "relevant",
      [
        "The description confirms engineering work involving the development, testing, or implementation of technical solutions.",
      ],
      "business-corporate-operations"
    );
  }

  // Clearly unrelated occupations are excluded after checking for
  // a stronger technology-career match.
  if (matchesAny(title, EXCLUDED_PATTERNS)) {
    return result("excluded", [
      "The job title identifies an occupation outside MuvFwd's technology-career focus.",
    ]);
  }

  // Specific technology-adjacent titles remain discoverable for review.
  if (matchesAny(titleAndDepartment, DIRECT_REVIEW_PATTERNS)) {
    return result("review", [
      "This role has a recognizable connection to technology-sector work, but its exact responsibilities may vary.",
    ]);
  }

  const hasTechnicalContext = matchesAny(
    searchableText,
    TECHNICAL_CONTEXT_PATTERNS
  );

  // Broader business and customer-facing titles need supporting context.
  if (
    hasTechnicalContext &&
    matchesAny(titleAndDepartment, CONTEXTUAL_REVIEW_PATTERNS)
  ) {
    return result("review", [
      "The role has a supporting connection to software, technology, digital products, or technical services and is retained for broader discovery.",
    ]);
  }

  // Generic technical titles remain discoverable, but are not automatically
  // assigned to a career area without stronger evidence.
  if (
    matchesAny(titleAndDepartment, [
      /\b(engineer|engineering|developer|architect|technical|technology)\b/i,
    ])
  ) {
    return result("review", [
      "The title suggests technical work, but the exact career area needs further classification.",
    ]);
  }

  // Other broad roles need both technical context and a role type that
  // plausibly connects to technology work.
  if (
    hasTechnicalContext &&
    matchesAny(titleAndDepartment, [
      /\b(analyst|manager|director|strategist|consultant|researcher|specialist|lead)\b/i,
    ])
  ) {
    return result("review", [
      "The role has a potentially relevant connection to technology or digital products, but its exact responsibilities need confirmation.",
    ]);
  }

  return result("excluded", [
    "No sufficiently clear connection to MuvFwd's technology-career focus was found.",
  ]);
}

export function classifyJobs(
  jobs: Job[]
): Array<
  Job & {
    relevanceStatus: JobRelevanceStatus;
    careerArea?: CareerArea;
    relevanceReasons: string[];
  }
> {
  return jobs.map((job) => {
    const classification = classifyJob(job);

    return {
      ...job,
      relevanceStatus: classification.status,
      careerArea: classification.careerArea,
      relevanceReasons: classification.reasons,
    };
  });
}
