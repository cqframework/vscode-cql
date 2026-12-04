const CPG_QUESTIONNAIRE_GENERATE = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-questionnaire-generate'
const CPG_INPUT_TEXT = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-input-text'
const CPG_INPUT_DESCRIPTION = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-input-description'
const CPG_FEATURE_EXPRESSION = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-featureExpression'

export function isQuestionnairePlanDef(planDef: any): boolean {
  if (!planDef || planDef.resourceType !== 'PlanDefinition') return false

  const hasCpgGenerate = (planDef.extension || []).some(
    (ext: any) => ext.url === CPG_QUESTIONNAIRE_GENERATE && ext.valueBoolean === true,
  )
  if (!hasCpgGenerate) return false

  const actions = planDef.action || []
  if (actions.length === 0) return false

  const hasNested = actions.some((a: any) => a.action && a.action.length > 0)
  return !hasNested
}

export function planDefToQuestionnaire(planDef: any): any {
  const action = planDef.action?.[0]
  if (!action) throw new Error('PlanDefinition has no actions')

  const id = planDef.id
    ? planDef.id.replace(/^PlanDefinition-/i, 'Questionnaire-')
    : undefined

  const questionnaire: any = {
    resourceType: 'Questionnaire',
    date: planDef.date,
    publisher: planDef.publisher,
    item: [],
  }
  if (id) questionnaire.id = id
  if (planDef.status) questionnaire.status = planDef.status
  questionnaire.title = action.title || planDef.title || 'Generated Questionnaire'

  const inputs = action.input || []
  for (let i = 0; i < inputs.length; i++) {
    const exts = inputs[i].extension || []

    const textExt = exts.find((e: any) => e.url === CPG_INPUT_TEXT)
    const descExt = exts.find((e: any) => e.url === CPG_INPUT_DESCRIPTION)
    const featureExt = exts.find((e: any) => e.url === CPG_FEATURE_EXPRESSION)

    const item: any = {
      linkId: `input-${i + 1}`,
      text: textExt?.valueString || `Question ${i + 1}`,
      type: 'boolean',
      required: true,
    }

    const itemExts: any[] = []
    if (descExt?.valueMarkdown || descExt?.valueString) {
      itemExts.push({
        url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl',
        valueCodeableConcept: {
          coding: [
            {
              system: 'http://hl7.org/fhir/questionnaire-item-control',
              code: 'help',
              display: 'Help-Button',
            },
          ],
          text: descExt.valueMarkdown || descExt.valueString,
        },
      })
    }
    if (featureExt?.valueExpression) {
      itemExts.push({
        url: CPG_FEATURE_EXPRESSION,
        valueExpression: featureExt.valueExpression,
      })
    }
    if (itemExts.length > 0) {
      item.extension = itemExts
    }

    questionnaire.item.push(item)
  }

  return questionnaire
}
