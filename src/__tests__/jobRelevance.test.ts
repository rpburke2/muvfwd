import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { CareerArea, Job } from "../types/job.js";
import { classifyJob, classifyJobs } from "../utils/jobRelevance.js";

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "greenhouse-acme-1",
    externalId: "1",
    sourceBoardId: "greenhouse:acme",
    company: "Acme Corp",
    title: "Software Engineer",
    description: "",
    location: "Remote",
    locations: ["Remote"],
    workplaceType: "remote",
    employmentType: "full-time",
    firstSeenAt: "2026-12-01T00:00:00Z",
    lastVerifiedAt: "2026-12-01T00:00:00Z",
    source: "greenhouse",
    sourceUrl: "https://boards.greenhouse.io/acme/jobs/1",
    originalUrl: "https://boards.greenhouse.io/acme/jobs/1",
    applicationUrl: "https://boards.greenhouse.io/acme/jobs/1#app",
    ...overrides,
  };
}

describe("classifyJob", () => {
  it("classifies representative roles as relevant across all 14 CareerArea categories", () => {
    const cases: Array<{ title: string; expectedArea: CareerArea }> = [
      { title: "Machine Learning Engineer", expectedArea: "ai-machine-learning" },
      { title: "Security Engineer", expectedArea: "cybersecurity" },
      {
        title: "Site Reliability Engineer",
        expectedArea: "devops-cloud-infrastructure",
      },
      { title: "Software Engineer", expectedArea: "software-engineering" },
      { title: "Data Engineer", expectedArea: "data-analytics" },
      { title: "Product Designer", expectedArea: "design-ux" },
      { title: "QA Engineer", expectedArea: "quality-assurance" },
      { title: "Product Manager", expectedArea: "product-operations" },
      {
        title: "Support Engineer",
        expectedArea: "technical-support-customer-experience",
      },
      {
        title: "Solutions Architect",
        expectedArea: "sales-solutions-business-development",
      },
      {
        title: "Developer Advocate",
        expectedArea: "marketing-growth-communications",
      },
      {
        title: "Business Systems Engineer",
        expectedArea: "business-corporate-operations",
      },
      { title: "Systems Administrator", expectedArea: "it-technical-services" },
      { title: "Software Intern", expectedArea: "internships-early-career" },
    ];

    for (const testCase of cases) {
      const result = classifyJob(makeJob({ title: testCase.title }));
      assert.equal(
        result.status,
        "relevant",
        `Expected ${testCase.title} to be relevant`,
      );
      assert.equal(
        result.careerArea,
        testCase.expectedArea,
        `Expected ${testCase.title} to map to ${testCase.expectedArea}`,
      );
      assert.ok(result.reasons.length > 0);
    }
  });

  it("prioritizes explicit tech rules over EXCLUDED_PATTERNS", () => {
    const securityEngineer = classifyJob(
      makeJob({ title: "Security Engineer" }),
    );
    assert.equal(securityEngineer.status, "relevant");
    assert.equal(securityEngineer.careerArea, "cybersecurity");

    const physicalSecurity = classifyJob(
      makeJob({ title: "Physical Security Specialist" }),
    );
    assert.equal(physicalSecurity.status, "excluded");

    const productDesignIntern = classifyJob(
      makeJob({ title: "Product Design Intern" }),
    );
    assert.equal(productDesignIntern.status, "relevant");
    assert.equal(productDesignIntern.careerArea, "design-ux");

    const nonTechIntern = classifyJob(
      makeJob({ title: "Mergers and Acquisitions Intern" }),
    );
    assert.equal(nonTechIntern.status, "excluded");
  });

  it("excludes unrelated occupations matched by EXCLUDED_PATTERNS", () => {
    const excludedTitles = [
      "Registered Nurse",
      "Claims Adjuster",
      "Accountant",
      "Corporate Counsel",
      "Executive Assistant",
    ];

    for (const title of excludedTitles) {
      const result = classifyJob(makeJob({ title }));
      assert.equal(result.status, "excluded", `Expected ${title} to be excluded`);
      assert.equal(result.careerArea, undefined);
    }
  });

  it("isolates role descriptions via getRoleDescription so company boilerplate does not qualify unrelated roles", () => {
    const boilerplateWithNonTechRole = classifyJob(
      makeJob({
        title: "Program Manager",
        description:
          "Acme builds a leading SaaS software platform on cloud infrastructure with modern APIs. " +
          "About the role: Coordinate office relocations, vendor catering, and facility schedules.",
      }),
    );

    assert.equal(boilerplateWithNonTechRole.status, "excluded");

    const technicalRoleSection = classifyJob(
      makeJob({
        title: "Program Manager",
        description:
          "Acme is a fast-growing company. " +
          "About the role: Lead cross-functional technical implementation for our SaaS software platform.",
      }),
    );

    assert.equal(technicalRoleSection.status, "review");
  });

  it("classifies review paths (direct review, contextual review, generic technical titles, and broad titles with technical context)", () => {
    // DIRECT_REVIEW_PATTERNS
    const directReview = classifyJob(
      makeJob({
        title: "Technical Recruiter",
        description: "Partner with hiring managers across the organization.",
      }),
    );
    assert.equal(directReview.status, "review");
    assert.equal(directReview.careerArea, undefined);

    // CONTEXTUAL_REVIEW_PATTERNS: with vs without technical context
    const contextualWithTech = classifyJob(
      makeJob({
        title: "Account Executive",
        description: "Manage the enterprise software and SaaS sales cycle.",
      }),
    );
    assert.equal(contextualWithTech.status, "review");

    const contextualWithoutTech = classifyJob(
      makeJob({
        title: "Account Executive",
        description: "Manage regional retail accounts and in-store merchandising.",
      }),
    );
    assert.equal(contextualWithoutTech.status, "excluded");

    // Generic technical title without specific career area
    const genericTechnical = classifyJob(
      makeJob({
        title: "Hardware Engineer",
        description: "Design circuit boards and lab fixtures.",
      }),
    );
    assert.equal(genericTechnical.status, "review");
    assert.equal(genericTechnical.careerArea, undefined);

    // Broad analyst/manager with vs without technical context
    const broadWithTech = classifyJob(
      makeJob({
        title: "Strategy Analyst",
        description: "Evaluate adoption metrics across our software platform.",
      }),
    );
    assert.equal(broadWithTech.status, "review");

    const broadWithoutTech = classifyJob(
      makeJob({
        title: "Strategy Analyst",
        description: "Evaluate commercial real estate leases.",
      }),
    );
    assert.equal(broadWithoutTech.status, "excluded");
  });

  it("handles special cases for Market Researcher and Operations Engineer", () => {
    const techMarketResearcher = classifyJob(
      makeJob({
        title: "Market Researcher",
        description:
          "Partner with user research and data science teams to evaluate product trends.",
      }),
    );
    assert.equal(techMarketResearcher.status, "relevant");
    assert.equal(techMarketResearcher.careerArea, "data-analytics");

    const nonTechMarketResearcher = classifyJob(
      makeJob({
        title: "Market Researcher",
        description: "Conduct focus groups for packaged beverage brands.",
      }),
    );
    assert.equal(nonTechMarketResearcher.status, "excluded");

    const buildingOpsEngineer = classifyJob(
      makeJob({
        title: "Operations Engineer",
        description:
          "Designs, builds, and implements data and technical solutions for internal operations.",
      }),
    );
    assert.equal(buildingOpsEngineer.status, "relevant");
    assert.equal(buildingOpsEngineer.careerArea, "business-corporate-operations");

    const nonBuildingOpsEngineer = classifyJob(
      makeJob({
        title: "Operations Engineer",
        description: "Monitor warehouse equipment maintenance and floor safety.",
      }),
    );
    assert.equal(nonBuildingOpsEngineer.status, "review");
    assert.equal(nonBuildingOpsEngineer.careerArea, undefined);
  });

  it("falls back to excluded when no technical signal exists", () => {
    const result = classifyJob(
      makeJob({
        title: "Office Coordinator",
        description: "Manage front desk reception and mail distribution.",
      }),
    );

    assert.equal(result.status, "excluded");
    assert.equal(result.careerArea, undefined);
    assert.ok(result.reasons.length > 0);
  });
});

describe("classifyJobs", () => {
  it("attaches relevanceStatus, careerArea, and relevanceReasons to each job", () => {
    const jobs = [
      makeJob({ id: "job-1", externalId: "1", title: "Software Engineer" }),
      makeJob({
        id: "job-2",
        externalId: "2",
        title: "Technical Recruiter",
        description: "Recruit across departments.",
      }),
      makeJob({
        id: "job-3",
        externalId: "3",
        title: "Registered Nurse",
        description: "Provide patient care.",
      }),
    ];

    const classified = classifyJobs(jobs);

    assert.equal(classified.length, 3);

    assert.equal(classified[0].id, "job-1");
    assert.equal(classified[0].relevanceStatus, "relevant");
    assert.equal(classified[0].careerArea, "software-engineering");
    assert.ok(classified[0].relevanceReasons.length > 0);

    assert.equal(classified[1].id, "job-2");
    assert.equal(classified[1].relevanceStatus, "review");
    assert.equal(classified[1].careerArea, undefined);
    assert.ok(classified[1].relevanceReasons.length > 0);

    assert.equal(classified[2].id, "job-3");
    assert.equal(classified[2].relevanceStatus, "excluded");
    assert.equal(classified[2].careerArea, undefined);
    assert.ok(classified[2].relevanceReasons.length > 0);
  });
});
