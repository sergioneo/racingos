#!/usr/bin/env node
import assert from 'node:assert/strict';
import { getDNFDetail } from '../physics/damage.js';

{
  const detail = getDNFDetail.call({
    lastFailureDetail: 'front-left wheel punctured',
    lastImpactSummary: {
      sourceLabel: 'barrier impact',
      impactSpeed: 123.4,
    },
  });

  assert.equal(
    detail,
    'front-left wheel punctured after barrier impact at 123 km/h',
    'DNF detail combines the failure and impact source'
  );
}

{
  const detail = getDNFDetail.call({
    lastFailureDetail: 'Engine failure',
    lastImpactSummary: null,
  });

  assert.equal(detail, 'Engine failure', 'DNF detail falls back to the failure label');
}

console.log('✓ damage: all tests passed');
