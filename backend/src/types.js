/**
 * @typedef {"CRITICAL"|"HIGH"|"MEDIUM"|"LOW"} Severity
 * @typedef {"VERIFIED_RUNTIME"|"PATTERN_MATCH"|"AI_SUGGESTED"} EvidenceType
 * @typedef {"DO NOT SHIP"|"REVIEW NEEDED"|"NO BLOCKERS DETECTED"} ReleaseGate
 *
 * @typedef {object} Issue
 * @property {string} id
 * @property {string|null} graphNodeId
 * @property {"SAST"|"DAST"} engine
 * @property {string} issueType
 * @property {Severity} severity
 * @property {string} owasp
 * @property {string} cwe
 * @property {string} title
 * @property {string} target
 * @property {string} evidence
 * @property {EvidenceType} evidenceType
 * @property {"RULE"|"AI_PROBE"} origin
 * @property {string} reproduce
 * @property {string|null} beforeScreenshot
 * @property {boolean} patchable
 * @property {string} fixTemplateId
 * @property {string} fixCodeSnippet
 * @property {string} cursorFixPrompt
 * @property {"NONE"|"SIMULATED_PREVIEW"|"REAL_VERIFIED"} fixStatus
 *
 * @typedef {object} FlowGraph
 * @property {Array<object>} nodes
 * @property {Array<object>} edges
 *
 * @typedef {object} AuditRun
 * @property {string} runId
 * @property {string} timestamp
 * @property {string} targetUrl
 * @property {string} folderPath
 * @property {ReleaseGate} releaseGate
 * @property {object} coverage
 * @property {{ critical: number, high: number, medium: number, passRate: number }} summary
 * @property {Array<Issue>} issues
 * @property {object} [context]
 * @property {object} [plan]
 * @property {Array<object>} [recommendedOrder]
 */

module.exports = {};
