import { expect } from 'chai';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  estimateNodeDimensions,
  isTerminal,
  planToGraph,
  resolveEdgeLabel,
  resolveOutcome,
  validateLabels,
} from '../../../../shared/planEditor/graphTransform';
import type { GraphNode, PlanGraph } from '../../../../shared/planEditor/graphTransform';
import { buildCqlIndex } from '../../../../shared/planEditor/cqlIndex';

// __dirname is the compiled dist/__test__/suite/shared/planEditor location; fixtures are plain
// JSON (never compiled by tsc), so they're read straight from the source tree — same pattern
// as execute-cql-file.test.ts / packageJson.test.ts referencing repo-root package.json.
function loadFixture(name: string): any {
  const p = join(__dirname, '../../../../../src/shared/planEditor/__fixtures__', name);
  if (!existsSync(p)) throw new Error(`Fixture not found: ${p}`);
  return JSON.parse(readFileSync(p, 'utf-8'));
}

const planDef = loadFixture('heart-transplant.json');
const graph: PlanGraph = planToGraph(planDef);

suite('planToGraph() — heart-transplant fixture', () => {
  test('produces the expected node/edge counts', () => {
    const decisionNodes = graph.nodes.filter(n => n.type === 'decision');
    const terminalNodes = graph.nodes.filter(n => n.type === 'terminal');

    expect(decisionNodes.length).to.equal(13);
    expect(terminalNodes.length).to.equal(15);
    expect(graph.edges.length).to.equal(27);
  });

  test('returns an empty graph for a non-PlanDefinition resource', () => {
    const result = planToGraph({ resourceType: 'Questionnaire', id: 'test' });
    expect(result.nodes).to.have.length(0);
    expect(result.edges).to.have.length(0);
  });

  test('returns an empty graph for null input', () => {
    const result = planToGraph(null);
    expect(result.nodes).to.have.length(0);
    expect(result.edges).to.have.length(0);
  });

  test('produces no dangling condition-expression references against the CQL index', () => {
    const cqlIndex = buildCqlIndex(planDef);
    const allCqlExpressions = new Set<string>();
    for (const lib of Object.values(cqlIndex)) {
      for (const name of Object.keys(lib)) {
        allCqlExpressions.add(name);
      }
    }

    const warnings = validateLabels(graph, allCqlExpressions);
    expect(warnings, warnings.map(w => w.message).join('\n')).to.have.length(0);
  });

  test('every node has valid width/height dimensions', () => {
    for (const node of graph.nodes) {
      expect(node.width, `node "${node.id}" missing width`).to.be.a('number');
      expect(node.height, `node "${node.id}" missing height`).to.be.a('number');
      expect(node.width).to.be.within(100, 400);
      expect(node.height).to.be.within(28, 300);
    }
  });
});

suite('resolveOutcome()', () => {
  const cases: Array<[string, string | undefined]> = [
    ['https://example.org/PlanDefinition/PAA-Approved', 'approved'],
    ['https://example.org/PlanDefinition/PAA-Denied', 'denied'],
    ['https://example.org/PlanDefinition/PAA-Pending', 'pending'],
    ['https://example.org/PlanDefinition/PAA-Approved|1.0.0', 'approved'],
    ['https://example.org/PlanDefinition/Other', undefined],
  ];

  for (const [input, expected] of cases) {
    test(`resolveOutcome("${input}") === ${expected}`, () => {
      expect(resolveOutcome(input)).to.equal(expected);
    });
  }
});

suite('resolveEdgeLabel()', () => {
  const cases: Array<[any, string]> = [
    [{ condition: [{ kind: 'applicability', expression: { expression: 'Has Heart Transplant' } }] }, 'Has'],
    [{ condition: [{ kind: 'applicability', expression: { expression: 'No Heart Transplant' } }] }, 'No'],
    [{ condition: [{ kind: 'applicability', expression: { expression: 'Unknown Heart Transplant' } }] }, 'Unknown'],
    [
      { condition: [{ kind: 'applicability', expression: { expression: 'Congenital Heart Disease Unknown' } }] },
      'Unknown',
    ],
    [{ condition: [] }, ''],
    [{}, ''],
  ];

  for (const [action, expected] of cases) {
    test(`resolveEdgeLabel(${JSON.stringify(action)}) === "${expected}"`, () => {
      expect(resolveEdgeLabel(action)).to.equal(expected);
    });
  }
});

suite('isTerminal()', () => {
  const cases: Array<[any, boolean]> = [
    [{ definitionCanonical: 'https://example.org/PlanDefinition/PAA-Approved' }, true],
    [{ definitionCanonical: 'https://example.org/PlanDefinition/PAA-Denied|1.0.0' }, true],
    [{ definitionCanonical: 'https://example.org/PlanDefinition/PAA-Pending' }, true],
    [{ definitionCanonical: 'https://example.org/PlanDefinition/PAA-Approved', action: [{ title: 'child' }] }, false],
    [{ definitionCanonical: 'https://example.org/PlanDefinition/Other' }, false],
    [{}, false],
  ];

  for (const [action, expected] of cases) {
    test(`isTerminal(${JSON.stringify(action)}) === ${expected}`, () => {
      expect(isTerminal(action)).to.equal(expected);
    });
  }
});

suite('estimateNodeDimensions()', () => {
  interface DimCase {
    type: GraphNode['type'];
    title: string;
    questions?: string[];
    expectedWidthMin: number;
    expectedWidthMax: number;
    expectedHeightMin: number;
  }

  const cases: DimCase[] = [
    { type: 'decision', title: 'Short', expectedWidthMin: 220, expectedWidthMax: 300, expectedHeightMin: 32 },
    { type: 'decision', title: 'A'.repeat(50), expectedWidthMin: 220, expectedWidthMax: 300, expectedHeightMin: 32 },
    { type: 'decision', title: 'A'.repeat(100), expectedWidthMin: 220, expectedWidthMax: 300, expectedHeightMin: 48 },
    { type: 'terminal', title: 'Short', expectedWidthMin: 180, expectedWidthMax: 280, expectedHeightMin: 47 },
    { type: 'terminal', title: 'A'.repeat(50), expectedWidthMin: 180, expectedWidthMax: 280, expectedHeightMin: 47 },
    { type: 'input', title: 'Short', expectedWidthMin: 180, expectedWidthMax: 260, expectedHeightMin: 28 },
    {
      type: 'input',
      title: 'Short',
      questions: ['Question 1'],
      expectedWidthMin: 200,
      expectedWidthMax: 260,
      expectedHeightMin: 40,
    },
    {
      type: 'input',
      title: 'Short',
      questions: ['Q1', 'Q2', 'Q3'],
      expectedWidthMin: 200,
      expectedWidthMax: 260,
      expectedHeightMin: 66,
    },
  ];

  for (const c of cases) {
    const label = `${c.type}("${c.title.length > 20 ? c.title.slice(0, 17) + '...' : c.title}"${
      c.questions ? `, [${c.questions.length} questions]` : ''
    })`;
    test(`${label} — width/height within expected range`, () => {
      const dims = estimateNodeDimensions(c.type, c.title, c.questions);
      expect(dims.width).to.be.within(c.expectedWidthMin, c.expectedWidthMax);
      expect(dims.height).to.be.at.least(c.expectedHeightMin);
    });
  }
});

suite('planToGraph() — robustness and id uniqueness', () => {
  const plan = (action: any[]) => ({ resourceType: 'PlanDefinition', action });
  const leaf = (id?: string) => ({ id, title: 't', definitionCanonical: 'http://x/PAA-Approved' });

  test('does not throw when extension.url is missing', () => {
    const g = planToGraph(plan([{ id: 'a', title: 'A', input: [{ extension: [{ valueString: 'q' }] }], definitionCanonical: 'http://x/PAA-Denied' }]));
    expect(g.nodes).to.have.length(1);
  });

  test('does not throw when condition.expression is missing', () => {
    const g = planToGraph(plan([{ id: 'a', title: 'A', condition: [{ kind: 'applicability' }], definitionCanonical: 'http://x/PAA-Denied' }]));
    expect(g.nodes).to.have.length(1);
    expect(g.nodes[0].data.cqlRefs).to.have.length(0);
  });

  const dupPlan = () => plan([{ id: 'p', title: 'P', action: [leaf('dup'), leaf('dup'), leaf('dup')] }]);

  test('duplicate action ids yield unique node ids', () => {
    const ids = planToGraph(dupPlan()).nodes.map(n => n.id);
    expect(new Set(ids).size).to.equal(ids.length);
    expect(ids).to.include.members(['dup', 'dup~2', 'dup~3']);
  });

  test('edge ids are unique with duplicate ids', () => {
    const ids = planToGraph(dupPlan()).edges.map(e => e.id);
    expect(ids).to.have.length(3);
    expect(new Set(ids).size).to.equal(3);
  });

  test('first occurrence keeps its original id', () => {
    const g = planToGraph(dupPlan());
    expect(g.nodes.filter(n => n.id === 'dup')).to.have.length(1);
    expect(g.nodes[1].id).to.equal('dup');
  });

  test('generated ids skip a user-supplied n-0', () => {
    const g = planToGraph(plan([leaf(undefined), leaf('n-0')]));
    const ids = g.nodes.map(n => n.id);
    expect(new Set(ids).size).to.equal(2);
    expect(ids[0]).to.not.equal('n-0');
    expect(ids[1]).to.equal('n-0');
  });

  test('repeated calls give identical ids', () => {
    const p = plan([leaf(undefined), leaf('dup'), leaf('dup'), leaf(undefined)]);
    const a = planToGraph(p);
    const b = planToGraph(p);
    expect(a.nodes.map(n => n.id)).to.deep.equal(b.nodes.map(n => n.id));
    expect(a.edges.map(e => e.id)).to.deep.equal(b.edges.map(e => e.id));
  });
});
