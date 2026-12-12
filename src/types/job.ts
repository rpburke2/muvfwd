export type JobSource =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workable"
  | "personio"
  | "teamtailor"
  | "recruitee"
  | "smartrecruiters"
  | "remotive"
  | "remoteok"
  | "weworkremotely"
  | "jobicy"
  | "himalayas"
  | "adzuna"
  | "usajobs";

export type WorkplaceType =
  | "remote"
  | "hybrid"
  | "onsite"
  | "unknown";

export type EmploymentType =
  | "full-time"
  | "part-time"
  | "contract"
  | "internship"
  | "temporary"
  | "unknown";

export type CareerArea =
  | "software-engineering"
  | "design-ux"
  | "devops-cloud-infrastructure"
  | "cybersecurity"
  | "data-analytics"
  | "ai-machine-learning"
  | "quality-assurance"
  | "product-operations"
  | "technical-support-customer-experience"
  | "sales-solutions-business-development"
  | "marketing-growth-communications"
  | "business-corporate-operations"
  | "it-technical-services"
  | "internships-early-career";

export type JobRelevanceStatus =
  | "relevant"
  | "review"
  | "excluded";

export interface Job {
  id: string;
  externalId: string;

  // Unique identity of the employer's job board.
  // Example: greenhouse:gitlab
  sourceBoardId?: string;

  company: string;
  title: string;
  description: string;

  location: string;
  locations: string[];
  officeLocations?: string[];

  workplaceType: WorkplaceType;
  employmentType: EmploymentType;

  department?: string;

  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryInterval?: string;

  postedAt?: string;
  updatedAt?: string;

  firstSeenAt: string;
  lastVerifiedAt: string;

  source: JobSource;

  sourceUrl: string;
  originalUrl: string;
  applicationUrl: string;

  requisitionId?: string;
  applicationDeadline?: string;

  // Provider-supplied tags (departments, categories, skills). Untrusted input;
  // used only as plain text for display/filter suggestions.
  tags?: string[];

  // Added by the MuvFwd relevance-classification layer.
  careerArea?: CareerArea;
  relevanceStatus?: JobRelevanceStatus;
  relevanceReasons?: string[];
}