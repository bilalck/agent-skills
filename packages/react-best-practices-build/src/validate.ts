#!/usr/bin/env node
/**
 * Validate rule files follow the correct structure
 */

import { readdir } from 'fs/promises'
import { join } from 'path'
import { Rule } from './types.js'
import { parseRuleFile } from './parser.js'
import { DEFAULT_SKILL, SKILLS, SkillConfig } from './config.js'

interface ValidationError {
  skill: string
  file: string
  ruleId?: string
  message: string
}

interface SkillValidationResult {
  skill: string
  ruleFiles: number
  errors: ValidationError[]
}

const SKILLS_REQUIRING_EXAMPLE_POLARITY = new Set(['react-best-practices'])

// Parse command line arguments
const args = process.argv.slice(2)
const validateAll = args.includes('--all')
const skillArg = args.find((arg) => arg.startsWith('--skill='))
const skillName = skillArg ? skillArg.split('=')[1] : null

function getTargetSkills(): SkillConfig[] {
  if (validateAll && skillName) {
    console.error('Cannot use --all and --skill together')
    process.exit(1)
  }

  if (validateAll) {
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

/**
 * Validate a rule
 */
function validateRule(
  rule: Rule,
  file: string,
  requireExamplePolarity: boolean
): ValidationError[] {
  const errors: ValidationError[] = []
  
  // Note: rule.id is auto-generated during build, not required in source files
  
  if (!rule.title || rule.title.trim().length === 0) {
    errors.push({
      skill: '',
      file,
      ruleId: rule.id,
      message: 'Missing or empty title',
    })
  }
  
  if (!rule.explanation || rule.explanation.trim().length === 0) {
    errors.push({
      skill: '',
      file,
      ruleId: rule.id,
      message: 'Missing or empty explanation',
    })
  }
  
  if (!rule.examples || rule.examples.length === 0) {
    errors.push({
      skill: '',
      file,
      ruleId: rule.id,
      message: 'Missing examples (need at least one code example)',
    })
  } else {
    // Filter out informational examples (notes, trade-offs, etc.) that don't have code
    const codeExamples = rule.examples.filter(
      (e) => e.code && e.code.trim().length > 0
    )

    const hasBad = codeExamples.some(
      (e) =>
        e.label.toLowerCase().includes('incorrect') ||
        e.label.toLowerCase().includes('wrong') ||
        e.label.toLowerCase().includes('bad')
    )
    const hasGood = codeExamples.some(e => 
      e.label.toLowerCase().includes('correct') || 
      e.label.toLowerCase().includes('good') ||
      e.label.toLowerCase().includes('usage') ||
      e.label.toLowerCase().includes('implementation') ||
      e.label.toLowerCase().includes('example')
    )
    
    if (codeExamples.length === 0) {
      errors.push({
        skill: '',
        file,
        ruleId: rule.id,
        message: 'Missing code examples',
      })
    } else if (requireExamplePolarity && !hasBad && !hasGood) {
      errors.push({
        skill: '',
        file,
        ruleId: rule.id,
        message: 'Missing bad/incorrect or good/correct examples',
      })
    }
  }
  
  const validImpacts: Rule['impact'][] = ['CRITICAL', 'HIGH', 'MEDIUM-HIGH', 'MEDIUM', 'LOW-MEDIUM', 'LOW']
  if (!validImpacts.includes(rule.impact)) {
    errors.push({
      skill: '',
      file,
      ruleId: rule.id,
      message: `Invalid impact level: ${rule.impact}. Must be one of: ${validImpacts.join(', ')}`,
    })
  }
  
  return errors
}

async function validateSkill(skill: SkillConfig): Promise<SkillValidationResult> {
  console.log(`\nValidating ${skill.name}...`)
  console.log(`Rules directory: ${skill.rulesDir}`)

  const files = await readdir(skill.rulesDir)
  const ruleFiles = files
    .filter((f) => f.endsWith('.md') && !f.startsWith('_') && f !== 'README.md')
    .sort()

  const errors: ValidationError[] = []

  for (const file of ruleFiles) {
    const filePath = join(skill.rulesDir, file)
    try {
      const { rule } = await parseRuleFile(filePath, skill.sectionMap)
      const ruleErrors = validateRule(
        rule,
        file,
        SKILLS_REQUIRING_EXAMPLE_POLARITY.has(skill.name)
      ).map((error) => ({
        ...error,
        skill: skill.name,
      }))
      errors.push(...ruleErrors)
    } catch (error) {
      errors.push({
        skill: skill.name,
        file,
        message: `Failed to parse: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    }
  }

  if (errors.length === 0) {
    console.log(`✓ ${skill.name}: ${ruleFiles.length} rule files are valid`)
  } else {
    console.log(`✗ ${skill.name}: ${errors.length} validation error(s)`)
  }

  return {
    skill: skill.name,
    ruleFiles: ruleFiles.length,
    errors,
  }
}

/**
 * Main validation function
 */
async function validate() {
  try {
    const targetSkills = getTargetSkills()
    console.log(`Validating ${targetSkills.length} skill(s)...`)

    const results: SkillValidationResult[] = []
    for (const skill of targetSkills) {
      results.push(await validateSkill(skill))
    }

    const allErrors = results.flatMap((result) => result.errors)
    const totalRuleFiles = results.reduce(
      (sum, result) => sum + result.ruleFiles,
      0
    )

    if (allErrors.length > 0) {
      console.error('\n✗ Validation failed:\n')
      allErrors.forEach((error) => {
        console.error(
          `  [${error.skill}] ${error.file}${
            error.ruleId ? ` (${error.ruleId})` : ''
          }: ${error.message}`
        )
      })
      process.exit(1)
    }

    console.log(
      `\n✓ All ${totalRuleFiles} rule files are valid across ${results.length} skill(s)`
    )
  } catch (error) {
    console.error('Validation failed:', error)
    process.exit(1)
  }
}

validate()
