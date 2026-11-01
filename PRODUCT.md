# Product
<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
Chinese automotive dealership operators managing multiple Xiaohongshu accounts. Existing repository documents establish the audience and workflows.

## Product Purpose
Find and qualify buyer leads, coordinate account operations, prepare content and support human review.

## Operating Context
Desktop-first operational work, with smaller-screen access. The approved standalone workspace is being migrated to the production console, preserving business behavior and APIs.

## Capabilities and Constraints
Standalone mocks use fictional data and local interactions without backend calls. The production migration retains server-rendered TypeScript, existing APIs and live business handlers; mock data and simulated action outcomes must not enter production. Preserve account identity, account state, operating metrics, profile, voice and management actions as discoverable information.

## Brand Commitments
The user confirmed on 2026-10-26: retain the 驭客 name and logo; color, navigation, layout and component language may be replaced. The user delegated the specific design decision.

## Evidence on Hand
Existing repository documentation and the extracted mock. No new customer claims or fabricated operational results.

## Product Principles
- Make account state and the next action immediately understandable.
- Enable comparison without repeating large containers.
- Reveal secondary detail on demand.
- Clearly distinguish mock feedback from live results.
