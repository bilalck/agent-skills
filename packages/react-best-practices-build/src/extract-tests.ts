#!/usr/bin/env node
/**
 * Extract test cases from rules for LLM evaluation
 */

import { readdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { Rule, TestCase } from './types.js'
import { parseRuleFile } from './parser.js'
import { DEFAULT_SKILL, SKILLS, SkillConfig, TEST_CASES_FILE } from './config.js'

interface ParsedRuleData {
  section: number
  rule: Rule
}

// Parse command line arguments
const args = process.argv.slice(2)
const buildAll = args.includes('--all')
const skillArg = args.find((arg) => arg.startsWith('--skill='))
const skillName = skillArg ? skillArg.split('=')[1] : null

function getTargetSkills(): SkillConfig[] {
  if (buildAll && skillName) {
    console.error('Cannot use --all and --skill together')
    process.exit(1)
  }

  if (buildAll) {
    return Object.values(SKILLS)
  }

  if (skillName) {
    const skill = SKILLS[skillName]
    if (!skill) {
      console.error(`Unknown skill: ${skillName}`)
      console.error(`Available skills: ${Object.keys(SKILLS).join(', ')}`)
      process.exit(1)
    }
    return [skill]
  }

  return [SKILLS[DEFAULT_SKILL]]
}

function assignRuleIds(parsedRules: ParsedRuleData[]): Rule[] {
  const sectionsMap = new Map<number, Rule[]>()

  for (const parsedRule of parsedRules) {
    if (!sectionsMap.has(parsedRule.section)) {
      sectionsMap.set(parsedRule.section, [])
    }
    sectionsMap.get(parsedRule.section)!.push(parsedRule.rule)
  }

  const sortedSections = Array.from(sectionsMap.keys()).sort((a, b) => a - b)
  const orderedRules: Rule[] = []

  for (const sectionNumber of sortedSections) {
    const rulesInSection = sectionsMap.get(sectionNumber)!
    rulesInSection.sort((a, b) =>
      a.title.localeCompare(b.title, 'en-US', { sensitivity: 'base' })
    )

    rulesInSection.forEach((rule, index) => {
      rule.id = `${sectionNumber}.${index + 1}`
      rule.subsection = index + 1
      orderedRules.push(rule)
    })
  }

  return orderedRules
}

async function parseRules(skill: SkillConfig): Promise<Rule[]> {
  const files = await readdir(skill.rulesDir)
  const ruleFiles = files
    .filter((f) => f.endsWith('.md') && !f.startsWith('_') && f !== 'README.md')
    .sort()

  const parsedRules: ParsedRuleData[] = []

  for (const file of ruleFiles) {
    const filePath = join(skill.rulesDir, file)
    try {
      const { section, rule } = await parseRuleFile(filePath, skill.sectionMap)
      parsedRules.push({ section, rule })
    } catch (error) {
      console.error(`Error processing ${skill.name}/${file}:`, error)
    }
  }

  return assignRuleIds(parsedRules)
}

/**
 * Extract test cases from a rule
 */
function extractTestCases(rule: Rule, ruleIdPrefix = ''): TestCase[] {
  const testCases: TestCase[] = []
  
  rule.examples.forEach((example) => {
    const code = example.code?.trim()
    if (!code) return

    const label = example.label.toLowerCase()
    const isBad =
      label.includes('incorrect') ||
      label.includes('wrong') ||
      label.includes('bad')
    const isGood = label.includes('correct') || label.includes('good')
    
    if (isBad || isGood) {
      testCases.push({
        ruleId: `${ruleIdPrefix}${rule.id}`,
        ruleTitle: rule.title,
        type: isBad ? 'bad' : 'good',
        code,
        language: example.language || 'typescript',
        description:
          example.description || `${example.label} example for ${rule.title}`,
      })
    }
  })
  
  return testCases
}

/**
 * Main extraction function
 */
async function extractTests() {
  try {
    const targetSkills = getTargetSkills()
    console.log(`Extracting test cases from ${targetSkills.length} skill(s)...`)
    console.log(`Output file: ${TEST_CASES_FILE}`)

    const allTestCases: TestCase[] = []

    for (const skill of targetSkills) {
      console.log(`\nProcessing ${skill.name}...`)
      const rules = await parseRules(skill)
      const ruleIdPrefix = targetSkills.length > 1 ? `${skill.name}:` : ''

      for (const rule of rules) {
        const testCases = extractTestCases(rule, ruleIdPrefix)
        allTestCases.push(...testCases)
      }
    }
    
    // Write test cases as JSON
    await writeFile(TEST_CASES_FILE, JSON.stringify(allTestCases, null, 2) + '\n', 'utf-8')
    
    console.log(`✓ Extracted ${allTestCases.length} test cases to ${TEST_CASES_FILE}`)
    console.log(
      `  - Bad examples: ${allTestCases.filter((tc) => tc.type === 'bad').length}`
    )
    console.log(
      `  - Good examples: ${
        allTestCases.filter((tc) => tc.type === 'good').length
      }`
    )
  } catch (error) {
    console.error('Extraction failed:', error)
    process.exit(1)
  }
}

extractTests()
