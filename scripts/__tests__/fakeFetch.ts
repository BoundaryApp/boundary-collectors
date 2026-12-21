/** Loaded with `node --import` ahead of a built collector, so running it reaches no vendor. */
import { fakeVendor } from '../../packages/service-cost-tables/src/testing.ts';
import { syntheticAnswer } from './syntheticVendors.ts';

globalThis.fetch = fakeVendor(syntheticAnswer).fetch;
