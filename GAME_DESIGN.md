# Jeopardy 2.0 — implementation specification

## Confirmed game rules

- Two regular rounds, each with six categories and five clues per category.
- Round 1 values: 100, 200, 300, 400, 500.
- Round 2 uses six new categories and values 200, 400, 600, 800, 1,000.
- Team scores carry between rounds.
- Final Jeopardy follows Round 2. Teams wager privately, answer privately, then the host reveals and judges.
- Three consecutive correct answers by the same team trigger a mini-game immediately.
- A wrong answer resets that team's streak. Other teams' answers do not affect it.
- Mini-game reward is automatic and cannot be banked. The mini-game starts immediately after the answer is resolved.
- Mini-games: Wheel of Fortune, Lightning Round, Mystery Box, Double or Nothing.
- Question bank is local to the host browser, with Excel import/export and downloadable backups.
- Existing phone buzzer remains one phone per team.
- TV receives only public game state. Answers, wagers, and host controls remain private.

## Architecture

### Question bank
Use a versioned JSON schema as the canonical format:
```json
{
  "version": 1,
  "rounds": [
    {
      "id": "round-1",
      "name": "Jeopardy",
      "categories": [
        {
          "name": "Category",
          "questions": [
            {
              "value": 100,
              "question": "Question text",
              "answer": "Answer text",
              "acceptedAnswers": [],
              "notes": ""
            }
          ]
        }
      ]
    }
  ],
  "finalJeopardy": {
    "category": "",
    "question": "",
    "answer": "",
    "acceptedAnswers": []
  }
}
```

The host browser owns the editable bank and persists it in localStorage. On room creation, it sends a validated snapshot to the server. The server stores the active snapshot in the room so all connected clients see the same game. Import should preview and validate before replacing the current bank. Export should support both JSON backup and Excel workbook.

### Server-side room state
- Active round and used clue IDs.
- Team score, current streak, and mini-game trigger state.
- Current clue and private answer.
- Mini-game type, phase, and private challenge answer where relevant.
- Final Jeopardy wager and answer submissions, private to host until reveal.
- Public state must never include clue answers, accepted answers, notes, wagers, or un-revealed submissions.

### Screen responsibilities
- TV: board, scores, streak indicators, public question, buzzer status, round transitions, mini-game animations, Final Jeopardy category/question/reveal, winner screen.
- Host: question bank editor/import/export, clue and buzzer controls, answer/judging, mini-game management, Final Jeopardy private submissions and judging.
- Team phones: buzzer during regular rounds; private Final Jeopardy submission interface only if that flow is later enabled. Default fallback is host-entered submissions.

## Implementation stages

1. **Game foundation:** versioned question-bank schema, two-round state, new-category board, round transition, and host-local bank persistence.
2. **Question manager:** built-in editor, Excel import/export, validation, preview, and JSON backup/restore.
3. **Streak engine:** server-authoritative streak tracking and automatic mini-game launch after three correct answers.
4. **Mini-games:** Wheel of Fortune, Lightning Round, Mystery Box, Double or Nothing, with host-private controls and public TV presentation.
5. **Final Jeopardy:** wager phase, question phase, private answer collection, reveal/judging, and final winner screen.
6. **Hardening:** reconnect/recovery, state validation, public/private payload audit, and end-to-end testing.

## Initial balancing defaults (editable later)
- Wheel: +100, +200, +300, double next correct clue, steal 100, and no reward.
- Lightning Round: 30 seconds; five quick questions; +100 per correct answer.
- Mystery Box: three choices with a mix of positive points, multiplier, and a modest penalty.
- Double or Nothing: team chooses a wager up to its current score; correct adds the wager, incorrect subtracts it.
- Final Jeopardy wager: 0 through current score.

These values are starting defaults and should be editable by the host rather than hard-coded game rules.
