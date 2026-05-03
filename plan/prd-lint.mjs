#!/usr/bin/env node
// loom-plan prd-lint
// Usage: node prd-lint.mjs <path-to-prd.md>
// Exit 0 = pass, 1 = fail (one or more checks failed), 2 = arg/IO error
//
// 13 checks ported from Superpowers / prd-taskmaster idioms:
//  1. Has a Goal section (## 2 or "## Goal" / "Goal")
//  2. Has at least 3 success criteria
//  3. Has at least 2 non-goals
//  4. Success criteria are measurable (verb + number / numeric token)
//  5. Has phases with dates (YYYY-MM-DD)
//  6. Has open-questions section (may be "(none)" but section must exist)
//  7. No "TBD" inside phase descriptions
//  8. No naked magic numbers in non-criterion lines without justification
//  9. Risks section has at least 3 risks
// 10. Each risk has a mitigation
// 11. Architecture section has at least one diagram (fenced code block) or ASCII flow
// 12. No more than 2 nesting levels of bullets
// 13. Codex critic verdict line filled in (not "PENDING")

import fs from "node:fs";
import path from "node:path";

const NUMERIC_RE = /\b\d+(\.\d+)?(%|k|K|m|M|s|ms|min|h|hr|hrs|d|days|x)?\b/;
const DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const BULLET_RE = /^(\s*)([-*+])\s+/;

function fail(msg) {
  console.error("ERROR:", msg);
  process.exit(2);
}

function loadPrd(p) {
  if (!p) fail("Usage: node prd-lint.mjs <path-to-prd.md>");
  if (!fs.existsSync(p)) fail("File not found: " + p);
  const raw = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
  return raw;
}

function findSection(raw, headingRegex) {
  // returns {start, end, body} for first matching heading; end is start of next heading or EOF
  const lines = raw.split("\n");
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (m && headingRegex.test(m[2])) {
      start = i;
      level = m[1].length;
      break;
    }
  }
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+/);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  return { start, end, body: lines.slice(start, end).join("\n") };
}

function bulletItems(sectionBody) {
  if (!sectionBody) return [];
  return sectionBody
    .split("\n")
    .filter((l) => /^\s*[-*+]\s+/.test(l) && !/^\s*[-*+]\s*\(none\)\s*$/i.test(l));
}

function tableRows(sectionBody) {
  if (!sectionBody) return [];
  // crude markdown table row detection: lines starting with | and containing at least 2 |
  return sectionBody
    .split("\n")
    .filter((l) => /^\s*\|/.test(l) && (l.match(/\|/g) || []).length >= 3)
    .filter((l) => !/^\s*\|\s*-+/.test(l))
    .filter((l) => !/^\s*\|\s*#\s*\|/.test(l));
}

function check1_goal(raw) {
  const s =
    findSection(raw, /^(2\.\s*Goal|Goal)$/i) || findSection(raw, /Goal/i);
  return {
    id: 1,
    name: "Has a Goal section",
    pass: !!s && s.body.trim().split("\n").length > 1,
    detail: s ? "found" : "missing ## Goal heading",
  };
}

function check2_success_count(raw) {
  const s =
    findSection(raw, /^(5\.\s*Success criteria|Success criteria|Success Criteria)$/i) ||
    findSection(raw, /Success criteria/i);
  if (!s) return { id: 2, name: "At least 3 success criteria", pass: false, detail: "section missing" };
  // count numbered list items (1. 2. 3.) or bullets
  const numbered = (s.body.match(/^\s*\d+\.\s+/gm) || []).length;
  const bullets = bulletItems(s.body).length;
  const total = Math.max(numbered, bullets);
  return {
    id: 2,
    name: "At least 3 success criteria",
    pass: total >= 3,
    detail: `found ${total}`,
  };
}

function check3_nongoals_count(raw) {
  const s = findSection(raw, /^(3\.\s*Non-goals|Non-goals|Non Goals)$/i) || findSection(raw, /Non-goals/i);
  if (!s) return { id: 3, name: "At least 2 non-goals", pass: false, detail: "section missing" };
  const items = bulletItems(s.body).length;
  return {
    id: 3,
    name: "At least 2 non-goals",
    pass: items >= 2,
    detail: `found ${items}`,
  };
}

function check4_measurable_criteria(raw) {
  const s =
    findSection(raw, /^(5\.\s*Success criteria|Success criteria|Success Criteria)$/i) ||
    findSection(raw, /Success criteria/i);
  if (!s) return { id: 4, name: "Success criteria measurable", pass: false, detail: "section missing" };
  const lines = s.body
    .split("\n")
    .filter((l) => /^\s*(\d+\.|[-*+])\s+/.test(l));
  if (lines.length === 0) return { id: 4, name: "Success criteria measurable", pass: false, detail: "no criterion lines" };
  // measurable = each line has a numeric token OR a binary observable verb (returns, equals, contains, exits)
  const VERB_BINARY = /\b(returns|equals|contains|matches|exits|is\s+true|is\s+false|>=|<=|=|>|<)\b/i;
  const measurable = lines.filter((l) => NUMERIC_RE.test(l) || VERB_BINARY.test(l));
  const ratio = measurable.length / lines.length;
  return {
    id: 4,
    name: "Success criteria measurable (verb + number)",
    pass: ratio >= 0.66 && lines.length >= 3,
    detail: `${measurable.length}/${lines.length} measurable`,
  };
}

function check5_phases_dated(raw) {
  const s = findSection(raw, /^(8\.\s*Phases|Phases|Phase\s+)$/i) || findSection(raw, /Phases/i);
  if (!s) return { id: 5, name: "Phases with dates", pass: false, detail: "section missing" };
  const phaseHeadings = (s.body.match(/^###\s+Phase\s+\d+/gim) || []).length;
  const dates = (s.body.match(DATE_RE) || []).length;
  return {
    id: 5,
    name: "Phases with concrete dates (YYYY-MM-DD)",
    pass: phaseHeadings >= 1 && dates >= phaseHeadings,
    detail: `${phaseHeadings} phases, ${dates} dates`,
  };
}

function check6_open_questions(raw) {
  const s = findSection(raw, /^(9\.\s*Open questions|Open questions|Open Questions)$/i) || findSection(raw, /Open questions/i);
  return {
    id: 6,
    name: "Open questions section present",
    pass: !!s,
    detail: s ? "found" : "section missing",
  };
}

function check7_no_tbd_in_phases(raw) {
  const s = findSection(raw, /^(8\.\s*Phases|Phases|Phase\s+)$/i) || findSection(raw, /Phases/i);
  if (!s) return { id: 7, name: 'No "TBD" inside phases', pass: false, detail: "phases missing" };
  const tbds = (s.body.match(/\bTBD\b/g) || []).length;
  return {
    id: 7,
    name: 'No "TBD" inside phase descriptions',
    pass: tbds === 0,
    detail: `${tbds} TBD occurrences`,
  };
}

function check8_no_magic_numbers(raw) {
  // Skip Success Criteria, Phases (dates expected), Risks (likelihood/impact), and code blocks.
  // Look in body text for naked numbers >= 100 outside whitelisted sections.
  const SECTIONS_TO_SKIP = [
    /Success criteria/i,
    /Phases/i,
    /Risks/i,
    /Architecture/i,
    /Codex critic verdict/i,
  ];
  const lines = raw.split("\n");
  let inCode = false;
  let suspicious = 0;
  let inSkipSection = false;
  let skipLevel = 0;
  for (const l of lines) {
    if (/^```/.test(l)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const heading = l.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      if (SECTIONS_TO_SKIP.some((r) => r.test(heading[2]))) {
        inSkipSection = true;
        skipLevel = heading[1].length;
      } else if (inSkipSection && heading[1].length <= skipLevel) {
        inSkipSection = false;
      }
      continue;
    }
    if (inSkipSection) continue;
    // suspicious = number >= 100 with no adjacent justification words
    const matches = l.match(/\b\d{3,}\b/g);
    if (!matches) continue;
    for (const num of matches) {
      const idx = l.indexOf(num);
      const ctx = l.slice(Math.max(0, idx - 40), idx + num.length + 40).toLowerCase();
      const justified = /(line|page|chat_id|port|year|version|because|since|approx|target|spec|sha|hash|date|202\d|201\d|http|window|cap|budget|kill|tokens|min(?:ute)?s?|sec(?:ond)?s?|ms|hour|day|week|month|message|messages|chars?|words?|files?|rows?|cols?|width|height|isbn|id\s*=|status|level)/.test(ctx);
      if (!justified) suspicious++;
    }
  }
  return {
    id: 8,
    name: "No naked magic numbers without justification",
    pass: suspicious === 0,
    detail: `${suspicious} suspicious numbers`,
  };
}

function check9_risks_count(raw) {
  const s = findSection(raw, /^(7\.\s*Risks|Risks|Risks and mitigations)$/i) || findSection(raw, /Risks/i);
  if (!s) return { id: 9, name: "At least 3 risks", pass: false, detail: "section missing" };
  const rows = tableRows(s.body);
  const bullets = bulletItems(s.body);
  const total = Math.max(rows.length, bullets.length);
  return {
    id: 9,
    name: "At least 3 risks",
    pass: total >= 3,
    detail: `found ${total}`,
  };
}

function check10_each_risk_mitigation(raw) {
  const s = findSection(raw, /^(7\.\s*Risks|Risks|Risks and mitigations)$/i) || findSection(raw, /Risks/i);
  if (!s) return { id: 10, name: "Each risk has a mitigation", pass: false, detail: "section missing" };
  const rows = tableRows(s.body);
  if (rows.length > 0) {
    // table form: count rows whose mitigation cell is non-empty
    let withMit = 0;
    for (const r of rows) {
      const cells = r.split("|").map((c) => c.trim()).filter((c) => c.length > 0);
      // expect cells: # | risk | likelihood | impact | mitigation
      if (cells.length >= 5 && cells[cells.length - 1].length > 2 && !/^-+$/.test(cells[cells.length - 1])) withMit++;
    }
    return {
      id: 10,
      name: "Each risk has a mitigation",
      pass: withMit === rows.length && rows.length >= 3,
      detail: `${withMit}/${rows.length} mitigated`,
    };
  }
  // bullet form: check each risk bullet has a child "mitigation" sub-bullet
  const lines = s.body.split("\n");
  let topBullets = 0;
  let topWithMit = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)([-*+])\s+(.*)/);
    if (!m) continue;
    if (m[1].length === 0) {
      topBullets++;
      // look ahead for an indented mitigation line
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*[-*+]\s+/.test(lines[j]) && lines[j].match(/^(\s*)/)[1].length === 0) break;
        if (/mitigat/i.test(lines[j])) {
          topWithMit++;
          break;
        }
      }
    }
  }
  return {
    id: 10,
    name: "Each risk has a mitigation",
    pass: topBullets > 0 && topWithMit === topBullets,
    detail: `${topWithMit}/${topBullets} mitigated`,
  };
}

function check11_arch_diagram(raw) {
  const s = findSection(raw, /^(6\.\s*Architecture|Architecture overview|Architecture)$/i) || findSection(raw, /Architecture/i);
  if (!s) return { id: 11, name: "Architecture has diagram", pass: false, detail: "section missing" };
  // fenced code block OR ASCII arrows (-->, ->, |) on multiple lines
  const fenced = /```[\s\S]*?```/.test(s.body);
  const arrowLines = (s.body.match(/^[^A-Za-z0-9\n]*[-=]+>/gm) || []).length;
  return {
    id: 11,
    name: "Architecture has diagram or ASCII flow",
    pass: fenced || arrowLines >= 2,
    detail: fenced ? "fenced block" : `${arrowLines} arrow lines`,
  };
}

function check12_bullet_nesting(raw) {
  const lines = raw.split("\n");
  let inCode = false;
  let maxDepth = 0;
  for (const l of lines) {
    if (/^```/.test(l)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = l.match(/^(\s*)[-*+]\s+/);
    if (!m) continue;
    const indent = m[1].length;
    // Treat 2 spaces or 4 spaces as one level. Use ceil(indent/2).
    const depth = Math.floor(indent / 2) + 1;
    if (depth > maxDepth) maxDepth = depth;
  }
  return {
    id: 12,
    name: "No more than 2 levels of bullet nesting",
    pass: maxDepth <= 2,
    detail: `max depth ${maxDepth}`,
  };
}

function check13_codex_verdict_filled(raw) {
  // Look for "Codex critic verdict:" line in front-matter / header AND a non-PENDING value.
  // Or look for the section "## 10. Codex critic verdict" with a VERDICT: line that is not "PENDING".
  const headerLine = raw.match(/Codex critic verdict:\s*(\S.*)/i);
  const section = findSection(raw, /Codex critic verdict/i);
  let verdictBody = section ? section.body : "";
  const verdictLine = verdictBody.match(/VERDICT:\s*(ship|revise|scrap|PENDING)/i);
  const headerVerdict = headerLine ? headerLine[1].replace(/[*_`]/g, "").trim() : "";
  const headerOk = headerVerdict && /^(ship|revise|scrap)$/i.test(headerVerdict);
  const sectionOk =
    verdictLine && /(ship|revise|scrap)/i.test(verdictLine[1]) && !/PENDING/i.test(verdictLine[1]);
  const pass = !!(headerOk || sectionOk);
  return {
    id: 13,
    name: "Codex critic verdict line filled in",
    pass: !!pass,
    detail: verdictLine ? `verdict=${verdictLine[1]}` : headerVerdict ? `header=${headerVerdict}` : "PENDING / missing",
  };
}

function main() {
  const argPath = process.argv[2];
  const raw = loadPrd(argPath);
  const checks = [
    check1_goal(raw),
    check2_success_count(raw),
    check3_nongoals_count(raw),
    check4_measurable_criteria(raw),
    check5_phases_dated(raw),
    check6_open_questions(raw),
    check7_no_tbd_in_phases(raw),
    check8_no_magic_numbers(raw),
    check9_risks_count(raw),
    check10_each_risk_mitigation(raw),
    check11_arch_diagram(raw),
    check12_bullet_nesting(raw),
    check13_codex_verdict_filled(raw),
  ];
  const passes = checks.filter((c) => c.pass).length;
  const fails = checks.filter((c) => !c.pass);
  console.log("loom-plan prd-lint  ::  " + path.basename(argPath));
  console.log("------------------------------------------------------------");
  for (const c of checks) {
    const tag = c.pass ? "PASS" : "FAIL";
    console.log(`${tag}  #${String(c.id).padStart(2, "0")}  ${c.name}  --  ${c.detail}`);
  }
  console.log("------------------------------------------------------------");
  console.log(`SUMMARY: ${passes}/13 passed, ${fails.length} failed`);
  if (fails.length === 0) {
    console.log("VERDICT: lint-pass — proceed to Codex critic");
    process.exit(0);
  } else {
    console.log("VERDICT: lint-fail — fix the failed checks before Codex critic");
    process.exit(1);
  }
}

main();
