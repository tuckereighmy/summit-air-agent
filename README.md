# Summit Air phone agent

A voice agent that answers the phone for a fictional residential HVAC company in New York City. It takes the caller's details, checks them, books a visit, and handles emergencies. The agent is called Casey.

This is a case study. The schedule and customer records are a simulated ServiceTitan in a Postgres database, not a real account.

## What it does on a call

1. Asks who is calling, then for the address.
2. Checks the address in code: is the ZIP in the service area, is the address a real one, and is it already a customer.
3. Asks about the problem, whether it is residential or a business, and whether anyone at the address is at risk.
4. Collects a callback number, the type of system, and how the technician gets in.
5. Offers times, reads the booking back, and books only on a clear yes.

At any point, a mention of gas, smoke, fire or carbon monoxide stops the conversation and plays a fixed safety script.

## How it is built

```
Caller  <->  Cartesia (hears, speaks)  <->  this code on Vercel, once per caller turn
                                              |-- safety check        plain code, runs first
                                              |-- reply model         writes what Casey says, calls tools
                                              |-- checks in code      ZIP, address, honesty guards
                                              |-- tools               find times, read back, book, callback
                                              |-- note-taker          second model, fills in job details
                                              v
                              call log, simulated ServiceTitan, NYC address list, on-call phone
```

Cartesia handles the phone line, speech-to-text and the voice. It treats this code as its language model and calls it every time the caller finishes speaking.

The design rule is that anything which must be right is decided in code, not by the model:

- **Safety.** Danger phrases are matched in code before any model runs, and the script is spoken word for word.
- **Booking.** Code writes the read-back and the "you're booked" line. A visit is saved only after the caller hears the exact read-back and says yes.
- **Honesty.** After the model speaks, code checks what it said. If it claims a booking, a hold or a callback that is not saved, code corrects it or makes it true.
- **Service area and address.** The ZIP is checked the moment it is heard. The address is checked against New York City's public address list, and an address that cannot be confirmed is handed to a person.
- **Emergencies.** No heat in winter, or no heat or cooling with someone at risk, is flagged as a priority and can ring an on-call phone.

## Where things live

| File | What it holds |
|---|---|
| `lib/prompt.ts` | Everything the model is told: the main prompt, the safety and Spanish prompts, and the per-turn notes |
| `lib/brain.ts` | One caller turn from start to finish, and the tools |
| `lib/rules.ts` | Hard rules in plain code: danger phrases, urgency, service area, spoken numbers |
| `lib/checks.ts` | Checks on what the model said and whether it really asked each question |
| `lib/address.ts` | The address check against the city's list |
| `lib/servicetitan.ts` | The only door to the schedule. Rewrite this file to connect a real ServiceTitan |
| `lib/store.ts`, `lib/alerts.ts` | The call log and the on-call alerts |
| `app/api/brain` | The endpoint Cartesia calls each turn |
| `scripts/` | Phone setup, practice callers, voice tests, and a call viewer |
| `tests/rules.test.ts` | Tests for every rule that runs in code |

## Testing

The rules that run in code have their own tests. They need no database and no model:

```bash
npx tsx --test tests/rules.test.ts
```

Practice callers, played by a model against the real agent and database, with the results checked in code:

```bash
npx tsx scripts/test-calls.ts
```

A computer voice calling the live agent through Cartesia, which measures the wait a caller hears:

```bash
npx tsx scripts/voice-test.ts elder
```

Every step of the most recent calls, as saved in the call log:

```bash
npx tsx scripts/show-calls.ts
```

## Setup

Copy `.env.example` to `.env.local` and fill it in. The database schema is in `db/schema.sql` and sample data comes from `scripts/seed.ts`. `scripts/connect-phone.ts` creates the Cartesia phone agent and points a number at the deployed code.

## Known limits

- Speech-to-text mishears unusual names and street names. The agent asks the caller to spell a street it cannot find, and a last name before booking.
- The note-taker's details reach the reply model one turn late, so some checks arrive one exchange after the caller gives the information.
- Spanish callers are recognised and get a callback in Spanish. Booking in Spanish is not built.
- On-call alerts are off unless a phone number and Cartesia key are set in the environment.
