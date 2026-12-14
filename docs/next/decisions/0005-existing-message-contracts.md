---
title: "ADR-0005: Existing message contracts on the event bus"
description: The platform event bus publishes and consumes the message formats services exchange today, unchanged, beside its own envelope.
---

# ADR-0005: Existing message contracts on the event bus

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-14. Roadmap Phase 4. Details: [Where the legacy packages
went](../platform-homes.md), [The stack](../stack.md).

## Context

The platform event bus (`platform/events`) wraps every message in an **envelope**: a JSON object with `id`, `type`,
`version`, a `payload` and a few more fields. That suits new topics. But services already exchange messages over
RabbitMQ in other shapes, and the consumers are other teams' services:

- dx-user-go publishes organisation membership changes to the `authz` exchange as a flat JSON object (`action`,
  `organisation_id`, `user_id`, …) with routing keys `org.member.added` and `org.member.removed`. dx-authz-go reads
  that object as it is.
- E-mail requests go straight to the control plane's queue through RabbitMQ's default exchange.
- Several services' configuration calls the exchange `exchange_name`, where the bus read `exchange`.
- A service whose broker is optional kept working when RabbitMQ was down at start-up: its publisher reconnected in
  the background. The bus left an optional component that failed at start-up missing for the whole run.

Wrapping these messages in an envelope would break their consumers. Changing a consumer needs its owners and a
coordinated deploy.

## Decision

The bus carries existing contracts **unchanged** (owner decision, 2026-12-14):

1. **Raw topics.** `Topic.Raw()` publishes the payload alone, byte for byte what today's consumers read.
   `Topic.To(exchange)` publishes to another exchange; `To(events.Direct)` publishes straight to the queue the topic
   names. How an event travels (`Event.Format`, `Event.Destination`) is kept beside it, not inside the envelope.
   The outbox (the table that holds events until they are published) stores both.
2. **Reading both shapes.** A received message is an envelope when it is a JSON object with a non-empty `type` and
   a `payload` (the rule dx-authz-go already uses), raw otherwise. A body that is not JSON is set aside as before.
3. **Attaching to existing queues.** `events.Subscribe` options `Queue(name)`, `Bind(patterns...)` and
   `From(exchange)` attach a consumer to a queue and exchange that already exist instead of the bus's own
   `<group>.<topic>` queue. A bus that cannot honour the options refuses them rather than ignoring them.
4. **`exchange_name`** is accepted as another name for `exchange`; `exchange` wins when both are set.
5. **Optional components connect in the background.** A RabbitMQ bus declared `optional: true` that is down at
   start-up is still handed to the application. Publishing fails until it connects, consumers start when it does,
   and readiness reports it without depending on it. A required broker that is down still stops the start-up.

## Consequences

- No consumer changes. dx-user-go moved its publishing onto the bus with the same exchange, routing keys and bodies;
  tests compare the bytes.
- New topics should still use the envelope: it carries the id, type and version a consumer needs to deduplicate and
  evolve. Raw topics are for contracts that already exist.
- Moving an existing contract to the envelope later is a change for its consumers. It is planned with them, not
  done by the SDK.
