"""
Optional local analysis helpers for already-collected postings.

The standalone artifact collector does not call this module and does not perform
technical relevance filtering; the TypeScript pipeline remains the authority for
relevance and publishing. These helpers remain available for local inspection and
for discovery's company-name normalization.

Everything here is plain pattern matching, so it's easy to tune if the optional
analysis is used: inspect dropped titles and adjust RULES below.
"""
import hashlib
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

CATEGORIES = {
    "software": "Software engineering",
    "data-ai": "Data, ML and AI",
    "devops": "DevOps, cloud and infrastructure",
    "security": "Security",
    "design": "UX and product design",
    "product": "Product and program management",
    "qa": "QA and test",
    "it": "IT, support and systems",
    "solutions": "Solutions, support engineering and developer relations",
    "eng-management": "Engineering leadership",
}


def norm_title(title):
    """Lowercase, punctuation to spaces. 'Front-End Engineer (React)' -> 'front end engineer react'."""
    t = re.sub(r"[/,()|:–—\-_&\[\]]+", " ", title.lower())
    return re.sub(r"\s+", " ", t).strip()


# ---------- what counts as a tech role ----------
# Order matters: the first rule that matches wins, so specific roles come before general ones.

RULES = [
    ("security", re.compile(
        r"\b(security|cyber ?security|infosec|information security|application security|appsec|"
        r"cloud security|product security|network security|infrastructure security) (\w+ )?"
        r"(engineer(ing)?|analyst|architect|researcher|developer|scientist|consultant)\b"
        r"|\b(information|cyber|application|cloud|product|network|infrastructure) security "
        r"(manager|director|lead|officer|specialist)\b"
        r"|\b(cyber ?security|infosec|appsec|pentest(er)?|penetration test(er|ing)?|red team|"
        r"soc analyst|ciso|chief information security officer|threat (intelligence|hunter|hunting|"
        r"detection)|incident response|detection engineer|vulnerability (management|analyst|"
        r"researcher)|grc analyst|identity and access management)\b")),
    ("qa", re.compile(
        r"\b(qa|sdet|quality assurance|test automation|software test(er|ing)?|software quality|"
        r"automation (test )?engineer|software (development )?engineer in test)\b")),
    ("devops", re.compile(
        r"\b(devops|dev ops|devsecops|site reliability|sre|platform engineer(ing)?|"
        r"infrastructure (engineer(ing)?|architect)|cloud (engineer(ing)?|architect|developer|"
        r"administrator|operations)|release engineer(ing)?|build engineer|systems reliability|"
        r"kubernetes|network (engineer|architect)|database (administrator|engineer)|dba|"
        r"(linux|windows|unix|storage|virtualization) (systems? )?(engineer|administrator|admin)|"
        r"production engineer(ing)?)\b")),
    ("data-ai", re.compile(
        r"\b(machine learning|deep learning|ai|ml|llm|nlp|genai|generative ai|computer vision|"
        r"mlops|applied ai) (\w+ )?(engineer(ing)?|scientist|researcher|developer|architect|"
        r"specialist|analyst)\b"
        r"|\b(engineer|scientist|researcher|developer) (\w+ )?(machine learning|ai|ml|llm|nlp|"
        r"deep learning|computer vision)\b"
        r"|\bdata (?!entry)(\w+ )?(engineer(ing)?|scientist|analyst|architect|developer)\b"
        r"|\b(analytics engineer|business intelligence|bi (developer|analyst|engineer)|"
        r"research scientist|applied scientist|prompt engineer|ai engineer)\b")),
    ("design", re.compile(
        r"\b(ux|ui|user experience|user interface|product design(er)?|interaction design(er)?|"
        r"design systems?|service design(er)?|experience design(er)?|content design(er)?|"
        r"design technologist|user researcher|usability|conversational design(er)?)\b"
        r"|\b(head|director|vp|lead) (of )?(product )?design\b")),
    ("product", re.compile(
        r"\b(product manager|product owner|technical product manager|group product manager|"
        r"associate product manager|technical program manager|tpm|product operations|"
        r"product analyst|head of product|director of product|vp (of )?product|"
        r"chief product officer|cpo)\b")),
    ("it", re.compile(
        r"\b(it support|help ?desk|service desk|desktop support|technical support specialist|"
        r"it technician|it specialist|it administrator|it manager|it director|it analyst|"
        r"it engineer|it operations|information technology|systems? administrator|sysadmin|"
        r"systems analyst|business systems analyst|network (administrator|technician)|"
        r"computer (technician|scientist|engineer|specialist)|end user (support|computing)|"
        r"salesforce (administrator|admin|developer)|netsuite|servicenow|"
        r"workday (analyst|developer|integration)|sap (consultant|developer|analyst|basis)|"
        r"erp (analyst|consultant|developer))\b")),
    ("solutions", re.compile(
        r"\b(solutions? (engineer|architect|consultant)|sales engineer|customer engineer|"
        r"support engineer|technical support engineer|technical account manager|"
        r"developer (advocate|relations|evangelist)|devrel|technical writer|"
        r"documentation engineer|implementation engineer|integration engineer|"
        r"forward deployed engineer|technical consultant|customer success engineer|"
        r"professional services engineer)\b")),
    ("eng-management", re.compile(
        r"\b(engineering|software|development|platform|infrastructure) (manager|director|lead)\b"
        r"|\b(director|head|vp|vice president|svp|evp)( of)? (software |platform |infrastructure |"
        r"data |machine learning |ai )?(engineering|technology)\b"
        r"|\b(cto|chief technology officer|tech lead|technical lead)\b")),
    ("software", re.compile(
        r"\b(software|backend|back end|front ?end|full ?stack|web|mobile|ios|android|embedded|"
        r"firmware|game|gameplay|graphics|blockchain|smart contract|react|node(js)?|python|java|"
        r"golang|rust|ruby|php|net|typescript|javascript|swift|kotlin|flutter|unity|wordpress|"
        r"shopify|rails|django|salesforce|c\+\+|c#|rendering|compiler|kernel|systems software|vr|"
        r"api|sdk) (\w+ )?(engineer(ing)?|developer|programmer|architect|dev)\b"
        r"|\b(programmer|sde|swe|member of technical staff|mts|developer experience|fullstack|"
        r"application (developer|architect))\b")),
]

# A title can match a rule yet still be wrong. Checked per category.
EXCLUDE = {
    "product": re.compile(r"\b(brand|merchandis|category|packag|food|beverage|pharma|consumer goods)\b"),
}

# Fallback for titles like "Staff Engineer": use the team name, and require tech words in the posting.
GENERIC_ENGINEER = re.compile(r"\b(engineer|developer|programmer)\b")
GENERIC_DESIGNER = re.compile(r"\bdesigner\b")
NON_SOFTWARE = re.compile(
    r"\b(mechanical|electrical|civil|chemical|manufacturing|process|industrial|structural|hvac|"
    r"mep|quality|reliability|test|field|validation|materials|aerospace|propulsion|petroleum|"
    r"environmental|biomedical|optical|rf|hardware|asic|fpga|pcb|power|energy|facilities|"
    r"maintenance|production|project|sales|support|service|applications?|packaging|supplier|"
    r"cost|controls|automation|safety|geotechnical|water|mining|nuclear)\b")
TECH_TEAM = re.compile(r"\b(engineering|software|platform|infrastructure|technology|developer|"
                       r"product engineering|core|applications?)\b")
DESIGN_TEAM = re.compile(r"\b(product|ux|ui|experience|design systems)\b")
DATA_TEAM = re.compile(r"\b(data|analytics|bi|machine learning)\b")
TECH_WORDS = re.compile(r"\b(software|code|coding|programming|api|apis|cloud|backend|frontend|python|"
                        r"java|typescript|javascript|react|sql|aws|kubernetes|microservices)\b")


def classify(nt, hint="", description=""):
    """Return a category key for tech roles, or None."""
    for category, rule in RULES:
        if rule.search(nt):
            exclude = EXCLUDE.get(category)
            if exclude and exclude.search(nt):
                continue
            return category
    team = hint.lower()
    if (GENERIC_ENGINEER.search(nt) and not NON_SOFTWARE.search(nt) and TECH_TEAM.search(team)
            and TECH_WORDS.search(description[:2000].lower())):
        return "software"
    if GENERIC_DESIGNER.search(nt) and DESIGN_TEAM.search(team):
        return "design"
    if re.search(r"\banalyst\b", nt) and DATA_TEAM.search(team):
        return "data-ai"
    return None


# ---------- seniority, work mode ----------

def seniority(nt, category):
    if re.search(r"\b(intern|internship|co op|coop|apprentice|working student)\b", nt):
        return "intern"
    if re.search(r"\b(director|head of|vp|vice president|svp|evp|chief|cto|ciso|cio|cpo)\b", nt):
        return "manager"
    if re.search(r"\b(lead|principal|staff|distinguished|fellow)\b", nt):
        return "lead"
    if category == "eng-management":
        return "manager"
    if re.search(r"\b(senior|sr|iii|iv)\b", nt):
        return "senior"
    if (re.search(r"\b(junior|jr|entry level|entry|new grad|graduate|early career|associate|trainee)\b", nt)
            or re.search(r"\bi$", nt)):
        return "entry"
    return "mid"


def work_mode(remote_flag, location, title, description):
    text = f"{location} {title}".lower()
    if "hybrid" in text:
        return "hybrid"
    if remote_flag or re.search(r"\b(remote|anywhere|work from home|wfh|distributed)\b", text):
        return "remote"
    start = description[:800].lower()
    if re.search(r"\b(fully remote|100% remote|remote[- ]first|work from anywhere)\b", start):
        return "remote"
    if "hybrid" in start:
        return "hybrid"
    return None


# ---------- skills ----------

_SKILL_PATTERNS = {
    "Python": r"python", "JavaScript": r"javascript|ecmascript", "TypeScript": r"typescript",
    "React": r"react(\.?js)?", "React Native": r"react native", "Vue": r"vue(\.?js)?",
    "Angular": r"angular(js)?", "Node.js": r"node\.?js", "Next.js": r"next\.?js",
    "HTML": r"html5?", "CSS": r"css3?", "Tailwind": r"tailwind", "SQL": r"sql",
    "PostgreSQL": r"postgres(ql)?", "MySQL": r"mysql", "MongoDB": r"mongo(db)?",
    "Redis": r"redis", "Elasticsearch": r"elastic ?search", "Kafka": r"kafka",
    "GraphQL": r"graphql", "REST APIs": r"rest(ful)? apis?", "AWS": r"aws|amazon web services",
    "Azure": r"azure", "GCP": r"gcp|google cloud", "Docker": r"docker",
    "Kubernetes": r"kubernetes|k8s", "Terraform": r"terraform", "Ansible": r"ansible",
    "Linux": r"linux", "Git": r"git|github|gitlab", "CI/CD": r"ci/cd|cicd|continuous integration",
    "Jenkins": r"jenkins", "Java": r"java", "Kotlin": r"kotlin", "Swift": r"swift",
    "C#": r"c#|c sharp", ".NET": r"\.net|asp\.net|dotnet", "C++": r"c\+\+", "Go": r"golang",
    "Rust": r"rust", "Ruby": r"ruby", "Rails": r"rails", "PHP": r"php", "Laravel": r"laravel",
    "Django": r"django", "Flask": r"flask", "FastAPI": r"fastapi", "Spring": r"spring boot|spring framework",
    "Scala": r"scala", "Spark": r"spark|pyspark", "Airflow": r"airflow", "dbt": r"dbt",
    "Snowflake": r"snowflake", "Databricks": r"databricks", "BigQuery": r"bigquery",
    "Tableau": r"tableau", "Power BI": r"power ?bi", "Looker": r"looker", "PyTorch": r"pytorch",
    "TensorFlow": r"tensorflow", "scikit-learn": r"scikit-?learn|sklearn", "Pandas": r"pandas",
    "Machine Learning": r"machine learning", "LLMs": r"llms?|large language models?",
    "NLP": r"nlp|natural language processing", "Computer Vision": r"computer vision",
    "Figma": r"figma", "Design Systems": r"design systems?", "User Research": r"user research",
    "Prototyping": r"prototyp(e|es|ing)", "Jira": r"jira", "Salesforce": r"salesforce",
    "ServiceNow": r"servicenow", "SAP": r"sap", "Agile": r"agile", "Scrum": r"scrum",
    "Selenium": r"selenium", "Cypress": r"cypress", "Jest": r"jest", "Playwright": r"playwright",
    "Splunk": r"splunk", "SIEM": r"siem", "Penetration Testing": r"penetration test(ing)?|pentest(ing)?",
    "Microservices": r"microservices?", "Android": r"android", "iOS": r"ios",
}
_SKILLS = [(name, re.compile(r"(?<![a-z0-9_+#.])(?:" + pat + r")(?![a-z0-9_+#])"))
           for name, pat in _SKILL_PATTERNS.items()]


def extract_skills(text, limit=25):
    text = text[:12000].lower()
    return [name for name, rx in _SKILLS if rx.search(text)][:limit]


# ---------- salary ----------

_SALARY = re.compile(
    r"\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d)?\s?[kK])\s*(?:-|–|—|to|and)\s*\$?\s?"
    r"(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d)?\s?[kK])")


def _amount(text):
    text = text.replace(",", "").replace(" ", "").lower()
    return int(float(text[:-1]) * 1000) if text.endswith("k") else int(text)


def extract_salary(text):
    """First plausible annual USD range in the text, else (None, None). Heuristic."""
    for match in _SALARY.finditer(text[:20000]):
        low, high = _amount(match.group(1)), _amount(match.group(2))
        if 25_000 <= low <= high <= 1_000_000 and high / low <= 3:
            return low, high
    return None, None


# ---------- identity ----------

_LEGAL = re.compile(r"\b(inc|llc|ltd|corp|corporation|co|company|gmbh|plc|limited)\b")


def norm_company(name):
    n = re.sub(r"[^a-z0-9 ]+", " ", name.lower())
    return " ".join(_LEGAL.sub(" ", n).split())


def dedupe_key(company, title, location, mode):
    place = "remote" if mode == "remote" else re.sub(r"[^a-z0-9 ]+", " ", (location or "").lower().split(",")[0]).strip()
    raw = f"{norm_company(company)}|{norm_title(title)}|{place}"
    return hashlib.sha1(raw.encode()).hexdigest()[:20]


def normalize_url(url):
    parts = urlsplit(url.strip())
    query = [(k, v) for k, v in parse_qsl(parts.query)
             if not k.lower().startswith("utm_") and k.lower() not in {"ref", "gh_src", "lever-source"}]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ""))


# ---------- the whole thing ----------

def build_row(job, rank, full_coverage):
    """Normalized collector job -> optional enrichment row, or None if not tech.

    The artifact collector does not call this function: technical relevance and
    publishing decisions belong to the TypeScript pipeline. It remains available
    as an optional local analysis helper for already-collected jobs.
    """
    title = (job.get("title") or "").strip()
    company = (job.get("company") or "").strip()
    url = normalize_url(job.get("url") or job.get("applicationUrl") or "")
    if not (title and company and url):
        return None

    nt = norm_title(title)
    description = job.get("description") or ""
    category = classify(nt, " ".join(job.get("tags") or []), description)
    if not category:
        return None

    remote = job.get("remote") or job.get("workplaceType") == "remote"
    mode = work_mode(remote, job.get("location") or "", title, description)
    low = job.get("salaryMin", job.get("salary_min"))
    high = job.get("salaryMax", job.get("salary_max"))
    if not low and not high:
        low, high = extract_salary(description)

    return {
        "url": url,
        "title": title,
        "company": company,
        "location": (job.get("location") or "").strip() or None,
        "work_mode": mode,
        "category": category,
        "seniority": seniority(nt, category),
        "skills": extract_skills(f"{title} {description}"),
        "salary_min": int(low) if low else None,
        "salary_max": int(high) if high else None,
        "description": description[:3000] or None,
        "source": job["source"],
        "origin": job.get("origin") or job.get("sourceBoardId"),
        "full_coverage": bool(full_coverage),
        "source_rank": rank,
        "dedupe_key": dedupe_key(company, title, job.get("location"), mode),
        "posted_at": job.get("postedAt") or job.get("posted"),
        "is_active": True,
    }
