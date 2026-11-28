# DartScorator – Dynamic Commentary and Player Performance Rating Engine

For voice setup, playback options and generating a preview, use the [Dynamic Commentary playing guide](playing.md#dynamic-commentary). For the implementation and storage, see the [development guide](development.md#dynamic-commentary).

## 1. Objective

Extend the existing DartScorator application with a professional, entertaining and highly configurable Dynamic Commentary Engine.

The system should simulate a live darts commentator who observes gameplay, evaluates player performance, identifies interesting situations, makes funny remarks, provides encouragement and occasionally makes sarcastic comments.

The commentary system must operate independently of the existing standard darts caller, score announcements, player-name announcements and game logic.

Commentary must feel natural, varied and entertaining rather than repetitive or mechanically triggered.

The implementation must be designed for future extensions, additional game modes, languages, TTS engines and commentary rule sets.

## 2. Analyse the existing implementation

Before implementing anything, thoroughly analyse the existing DartScorator codebase, including:

- Application architecture and frontend/backend communication.
- Existing scoring engines and game state management.
- X01 and Cricket implementations.
- Other available game modes.
- Player profiles and historical statistics.
- Existing audio playback and announcement queues.
- Existing TTS implementations, engines, models and languages.
- Existing player-name WAV generation.
- Existing score announcement WAV files.
- Administration and game settings.
- Database structure.
- Remote gameplay and WebRTC implementation.
- Undo/redo functionality.
- Existing deployment and Docker configurations.

Reuse existing components whenever appropriate.

Do not introduce a second incompatible TTS implementation if a reusable TTS service already exists.

Do not replace existing functional scoring, caller or audio functionality.

Follow the actual architecture and programming languages found in the repository.

## 3. Architecture

Implement the commentary system as a modular service with the following logical components:

1. Game Event Collector
2. Performance Metrics Engine
3. Commentary Rule Engine
4. Commentary Selection Engine
5. TTS Provider Manager
6. Background Audio Generation Queue
7. Persistent Audio Cache
8. Commentary Playback Scheduler
9. Audio Playback Coordinator
10. Commentary Administration Interface
11. Monitoring and Debug Interface

The logical data flow should be:

Game events → Performance metrics → Rule evaluation → Commentary selection → Audio cache lookup → Background TTS generation if required → Ready-to-play queue → Playback scheduler → Audio output.

The scoring engine must never wait for any of these components to complete.

## 4. Commentary rule configuration

Use the supplied `dartscorator_commentary_rules.json` as the initial commentary rule library.

The supplied file contains a proposed set of more than 80 commentary indicators.

Inspect and validate every rule against the actual game state and available statistics.

Where necessary, adapt the rule conditions to match the real DartScorator data structures.

Do not silently enable rules that depend on unavailable or unreliable information.

Extend the JSON structure where required to support:

- Unique rule ID
- Display name
- Description
- Category
- Supported game modes
- Trigger event
- Multiple conditions
- AND/OR condition groups
- Minimum sample size
- Priority
- Probability
- Humour level
- Sentiment
- Per-player cooldown
- Global rule cooldown
- Maximum occurrences per leg
- Maximum occurrences per match
- Commentary relevance type
- Expiration policy
- Playback constraints
- Whether pre-generation is possible
- Named and anonymous text variants
- Multiple announcement alternatives
- Multilingual announcement templates
- Enabled/disabled status

Use a safe, declarative rule evaluation mechanism.

Never use arbitrary executable JavaScript, eval or executable expressions originating from imported JSON configurations.

Support import and export of complete commentary rule libraries.

Provide schema validation and meaningful validation errors.

## 5. Commentary indicators

Support as many of the supplied indicators as can reliably be calculated.

The initial rule library should cover at least the following categories:

### Throw and score performance

- Three missed darts
- Extremely low visit scores
- Scores below 10, 20 and 30
- Three single ones
- Three single fives
- Three single twenties
- Three single nineteens
- Breakfast score of 26
- Scores of 22, 69 and 99
- Scores of 100 or more
- Scores of 140, 171, 177 and 180
- Three trebles
- Three doubles
- Multiple bullseyes
- Repeated identical scores
- First treble in a leg
- Strong recovery after a missed dart
- Unusually distributed throws
- Multiple consecutive missed darts

### Performance and statistics

- Very low leg average
- High leg average
- Improving average
- Declining average
- Recent form compared with historical performance
- Multiple consecutive poor visits
- Multiple consecutive strong visits
- New personal best
- Better-than-usual performance
- Worse-than-usual performance
- Unusually long leg
- Exceptional scoring consistency
- Recovery after a series of poor throws
- Strong first-nine-dart average

### Checkout situations

- Bust
- Consecutive busts
- Remaining on double one
- Multiple visits stuck on the same double
- Missed checkout opportunities
- Missed match darts
- Successful high checkout
- Big fish checkout
- Bullseye checkout
- First-dart checkout
- Nine-dart finish
- Fast leg finish
- Bogey numbers
- Difficult remaining scores
- Repeated missed doubles
- Recovery from checkout difficulties

### Match dynamics

- Large lead
- Large deficit
- Overtaking an opponent
- Unexpected comeback
- Both players close to finishing
- Deciding leg
- Deciding set
- Match point
- Consecutive leg wins
- Whitewash victory
- Underdog victory
- Close match
- Match winner

### General observations

- Unusually long player turn
- Fast player turn
- Long match duration
- Random darts-related humour
- Encouragement after poor performance
- Entertainment during genuine idle periods
- General performance summaries
- Funny observations about the match

### Cricket

- High number of marks
- Nine-mark visit
- Zero useful marks
- Closing multiple numbers
- Large points advantage
- Unexpected comeback
- Closing all required numbers
- Strong Cricket performance

Ensure that indicators requiring knowledge of intended targets, missed doubles or individual dart positions are only used when those facts can reliably be established.

Never confuse a low score with a missed dart.

## 6. Player Performance Rating Engine

Introduce an internal performance rating system that evaluates players continuously during a match.

The rating must not change the official score, player ranking or game rules.

Use available metrics such as:

- Current visit score
- Average score per three darts
- First-nine average
- Recent five-visit average
- Historical player average
- Current leg average
- Current match average
- Checkout percentage, if reliably available
- Treble percentage
- Miss percentage
- Bust frequency
- Scoring consistency
- Performance trend
- Number of darts played
- Difference from opponents
- Match situation

Generate an internal performance classification such as:

- Exceptional
- Excellent
- Above personal average
- Average
- Below personal average
- Poor
- Very poor
- Improving
- Declining
- Recovering
- Inconsistent

Prefer comparisons against a player's own historical performance instead of comparing every player to professional darts standards.

For new players without sufficient historical statistics, use configurable absolute thresholds.

Require a sufficient sample size before drawing conclusions about performance.

Avoid repeatedly making negative comments about inexperienced players.

## 7. Configurable humour levels

Provide five selectable humour levels.

### Level 0 – Professional

Factual observations and professional commentary without jokes.

### Level 1 – Friendly

Positive remarks, encouragement and light humour.

### Level 2 – Funny

Regular jokes, funny observations and mild sarcasm.

### Level 3 – Roast

Cheeky remarks and stronger sarcasm.

### Level 4 – Pub Mode

More provocative darts-related banter and optionally mild profanity.

Pub Mode must be explicitly enabled and must never be enabled by default.

Maintain appropriate limits on repeated negative commentary even in Roast or Pub Mode.

Commentary should focus on gameplay and performance rather than personal characteristics.

Where possible, allow individual players to opt out of negative commentary.

## 8. Multilingual commentary

Implement full multilingual support from the beginning.

The commentary language must be independently selectable from:

- Application interface language.
- Standard score announcement language.
- Player-name announcement language.
- Individual player language preferences.

Initially support at least:

- English
- German

Create natural German versions of the English commentary templates.

Do not simply translate English wordplay literally if the joke does not work in German.

Allow additional languages to be added without modifying the commentary engine.

A suggested announcement structure is:

```json
{
  "announcements": {
    "en": {
      "named": [
        "{player}, the board is still waiting for an introduction."
      ],
      "anonymous": [
        "Three darts, zero points. The wall is having a great game."
      ]
    },
    "de": {
      "named": [
        "{player}, die Dartscheibe wartet immer noch auf eine persönliche Vorstellung."
      ],
      "anonymous": [
        "Drei Darts, null Punkte. Die Wand spielt heute hervorragend."
      ]
    }
  }
}
```

Support dynamic placeholders such as:

- `{player}`
- `{opponent}`
- `{score}`
- `{average}`
- `{personalAverage}`
- `{remaining}`
- `{checkout}`
- `{leg}`
- `{set}`
- `{dartsThrown}`
- `{scoreDifference}`
- `{matchDuration}`
- `{consecutiveMisses}`

Format numbers correctly for the selected language.

Validate placeholders before submitting text to TTS.

Never speak unresolved placeholders.

If a selected language has no valid commentary variant, skip the announcement or use an explicitly configured fallback language.

Do not unexpectedly mix languages.

## 9. TTS Provider Manager

The commentary engine must not be restricted to a specific TTS engine or model.

Inspect and reuse all TTS engines and models already implemented or configured in DartScorator.

Create or extend a common TTS provider interface supporting:

- Listing available engines
- Listing installed or configured models
- Listing supported languages
- Listing available voices
- Checking model availability
- Checking provider health
- Generating audio
- Generating previews
- Reporting generation progress when supported
- Reporting errors
- Cancelling generation when supported
- Configuring provider-specific options

Keep provider-specific implementation details outside the commentary engine.

Support local and remote TTS providers through interchangeable adapters.

Existing Piper models may include:

- `en_US-ryan-high`
- `de_DE-thorsten-high`

These are examples, not hardcoded restrictions.

The application must automatically expose other available TTS engines and models.

The following settings must be independently selectable:

1. Commentary language
2. TTS engine/provider
3. TTS model
4. Voice
5. Speech speed, if supported
6. Pitch, if supported
7. Provider-specific voice parameters

Filter models and voices according to the selected language and provider capabilities.

Do not show unsupported controls.

Provide a text input and Preview button so administrators can test any selected TTS configuration.

Allow the commentary voice to differ from the existing standard darts caller voice.

Keep API keys and provider credentials exclusively on the backend.

Never automatically send player names or other user data to external TTS providers without the appropriate configuration and consent.

## 10. Critical requirement: asynchronous TTS generation

TTS generation may be very slow.

Depending on the selected model, hardware, provider and current system load, generating a single announcement may take anywhere from less than a second to several minutes.

The implementation must explicitly accommodate this.

Under no circumstances may TTS generation:

- Block score entry.
- Block throw processing.
- Delay player changes.
- Delay leg or set transitions.
- Delay checkout processing.
- Delay WebSocket messages.
- Block the frontend.
- Block the standard score caller.
- Freeze animations.
- Interrupt remote gameplay.

Do not call blocking TTS functions from game event handlers.

Use a separate asynchronous background worker, worker process or equivalent architecture appropriate for the existing application.

CPU-intensive TTS generation must not execute directly on the main application event loop.

Implement a configurable background generation queue.

Each generation job should contain:

- Unique job ID
- Commentary rule ID
- Event ID
- Match ID
- Player ID, if applicable
- Original commentary text
- Resolved commentary text
- Selected language
- Selected TTS provider
- Selected model
- Selected voice
- Voice configuration
- Creation timestamp
- Priority
- Relevance classification
- Expiration timestamp, if applicable
- Retry count
- Generation state
- Cache key
- Configuration revision

Support the following job states:

- Pending
- Waiting for worker
- Generating
- Completed
- Failed
- Cancelled
- Expired

Use bounded queue sizes and configurable worker concurrency.

Default to conservative concurrency on resource-constrained systems such as Raspberry Pi installations.

Where practical, keep local models loaded between requests to avoid unnecessary startup overhead.

Do not repeatedly load and unload large TTS models for every individual announcement.

Use provider-specific timeouts and retry policies.

Do not apply a short universal timeout that prevents slower but functional TTS models from completing.

Measure actual generation duration for every job.

Expose average generation time per provider and model.

## 11. Separate audio generation from announcement validity

This is a critical design requirement.

The time when an announcement is generated and the time when it is played must be completely independent.

An announcement generated successfully after 90 seconds may still be useful as a reusable cached audio file, even if the original triggering event is no longer relevant.

Introduce the following commentary relevance classifications.

### A. Immediate event commentary

Examples:

- Three missed darts
- Score of 180
- Bust
- Successful checkout

These announcements refer to a particular event.

They should normally only play while that event remains relevant.

Use relatively short playback validity periods and invalidate them when necessary.

If generation finishes too late, cache the resulting audio for future use where appropriate, but do not play outdated commentary.

### B. Recent performance commentary

Examples:

- A series of poor visits
- An improving average
- Excellent scoring over the last few rounds
- A player struggling with doubles

These announcements can remain relevant for several visits.

Re-evaluate their conditions immediately before playback.

They may be played considerably later than the initial trigger if the underlying observation is still valid.

### C. Match-context commentary

Examples:

- A player is having an unusually good match
- A player is significantly above their historical average
- The match is unusually close
- The game has been running for a long time

These announcements can remain relevant for minutes.

They should be generated proactively when appropriate and played whenever a suitable opportunity occurs.

### D. Evergreen commentary

Examples:

- The board is round. The excuses can be any shape.
- Remember, the trebles are the small bits.
- Every visit is a fresh opportunity.
- Darts is a simple game, until you actually start playing.

These announcements are not bound to a specific scoring event.

Generate them in advance whenever possible.

They may be played at any suitable time during gameplay.

Avoid repetitive playback.

### E. Match milestone commentary

Examples:

- Leg won
- Set won
- Deciding leg
- Match won
- Personal record

These announcements remain associated with a specific milestone.

Their playback validity must reflect the current match state.

A match-winning announcement must never be played during an unrelated new match.

## 12. Proactive audio generation and pre-generation

Do not rely exclusively on real-time TTS generation.

Introduce three audio preparation strategies.

### Strategy 1 – Static library generation

Generate static commentary announcements in advance.

Provide an administration function to generate the complete commentary audio library for a selected combination of language, provider, model and voice.

Allow generation of:

- All commentary rules
- Selected categories
- Selected humour levels
- Individual rules
- Missing audio files only
- Evergreen commentary only

This should be resumable after application restarts where practical.

### Strategy 2 – Player-specific preparation

When players are added to a match, optionally prepare frequently used personalised announcements in the background.

For example:

- Player-specific encouragement
- Player-specific low-score comments
- Player-specific performance observations
- Common player-specific checkout remarks

Limit the number of personalised files to avoid excessive storage consumption and TTS costs.

Reuse previously generated player-name announcements where appropriate.

Support an optional hybrid approach using existing player-name WAV files followed by pre-generated commentary.

Only use concatenated audio when the result sounds natural and the language and voice configurations are compatible.

Otherwise, generate the complete sentence.

### Strategy 3 – Predictive generation

Prepare potentially useful commentary before the corresponding situation occurs.

Examples:

- A player approaching a checkout
- A player showing a declining average
- A close match entering its final leg
- A player approaching a personal record
- Frequently occurring low-score situations

Predictive generation must be optional and resource-aware.

Do not allow speculative generation to overwhelm the queue.

Actual triggered commentary must take priority over speculative background work.

Avoid generating large numbers of unique announcements containing volatile numeric values.

Prefer reusable qualitative announcements when the selected TTS engine is slow.

## 13. Persistent audio cache

Implement a persistent, content-addressed audio cache.

The cache key must include all audio-relevant parameters:

- Resolved announcement text
- Language
- TTS provider
- Model identifier
- Model revision, when available
- Voice
- Speech speed
- Pitch
- Other synthesis parameters
- Output audio format

Identical synthesis requests must reuse the same cached audio file.

Do not generate duplicate WAV files if an identical job is already pending or running.

Use atomic file writes to prevent incomplete WAV files from being considered valid.

Validate generated audio files before marking them as ready.

Use an audio format compatible with the existing DartScorator playback infrastructure.

Provide configurable cache size limits and cleanup policies.

Track:

- Total cached files
- Cache storage usage
- Cache hit rate
- Last-used timestamps
- Generation duration
- Provider/model associations
- Failed generation attempts

Changing language, TTS provider, model or voice must select the corresponding cache entries.

Do not delete previously generated audio merely because another voice is selected.

Allow administrators to delete unused audio, clear individual model caches or regenerate specific announcements.

Ensure cache files persist across Docker container restarts through appropriate persistent storage.

## 14. Audio playback scheduler

Implement a dedicated scheduler responsible for determining when commentary may be played.

Do not play commentary immediately merely because TTS generation has finished.

The scheduler must check:

- Whether commentary is enabled.
- Whether the match still exists.
- Whether the announcement remains relevant.
- Whether the selected voice configuration is still active.
- Whether the triggering event was undone.
- Whether the standard caller is currently speaking.
- Whether higher-priority audio is waiting.
- Whether the minimum commentary interval has elapsed.
- Whether the player or category cooldown has elapsed.
- Whether the announcement has already been played.
- Whether the current game phase permits commentary.
- Whether audio playback has been enabled by the browser.

Commentary should be allowed at suitable opportunities such as:

- After the standard score announcement.
- Between player turns.
- During dart collection.
- During short gameplay pauses.
- During leg and set breaks.
- During genuine inactivity.
- After match milestones.
- During a match, provided no important audio is interrupted.

Do not require the player to stop playing while commentary is being spoken.

Avoid commentary bursts.

If several announcements are eligible, select the single most appropriate one.

Do not play all accumulated announcements in sequence after a long TTS generation delay.

## 15. Audio priorities

Integrate the commentary scheduler with the existing audio playback infrastructure.

Use a shared audio playback coordinator to prevent overlapping announcements.

Suggested priority order:

1. Essential game and system announcements
2. Checkout, leg, set and match announcements
3. Standard score announcements
4. Player-name announcements associated with gameplay
5. Important performance commentary
6. Funny event-related commentary
7. General contextual commentary
8. Random evergreen commentary

Preserve the existing ordering of standard caller announcements where required.

Higher-priority gameplay audio must not wait behind a backlog of funny commentary.

If necessary, allow low-priority commentary to be interrupted with a short fade-out when essential gameplay audio becomes available.

Interrupted commentary should normally be discarded rather than replayed from the beginning.

Provide independent volume controls for the caller and commentary.

## 16. Slow TTS mode and automatic adaptation

Introduce an optional automatic adaptation mechanism based on measured TTS generation performance.

Support three generation strategies:

- Automatic
- Real-time preferred
- Pre-generated audio preferred

When Automatic mode detects that the selected model generates audio slowly:

- Increase the preference for cached commentary.
- Reduce real-time dynamic synthesis.
- Prefer evergreen and context-independent phrases.
- Prepare frequently used announcements in advance.
- Limit player-specific generation.
- Avoid generating announcements with constantly changing numeric values.
- Increase the preference for commentary that remains relevant for longer periods.

Never automatically change the selected voice, model or language without user approval.

If a TTS provider becomes unavailable, continue gameplay normally.

Use compatible cached commentary where available.

An alternative provider or model may only be used if the administrator explicitly configures it as a fallback.

## 17. Commentary selection and repetition prevention

The system must feel like a natural commentator.

Implement:

- Weighted random selection
- Rule priorities
- Configurable trigger probability
- Per-rule cooldowns
- Per-player cooldowns
- Global commentary cooldown
- Category cooldowns
- Phrase repetition prevention
- Positive/negative commentary balancing
- Maximum consecutive negative comments
- Maximum comments per player within a time window
- Context-aware phrase selection

When multiple rules match the same event, avoid generating or playing all matching announcements.

For example, a score of 180 may match a high-score rule, a three-treble rule and a maximum-score rule.

Select the most interesting appropriate announcement.

Prefer available cached audio where the difference in commentary relevance is small.

Use a shuffle-bag or equivalent mechanism to cycle through alternative phrases before repeating them.

## 18. Undo, redo and match lifecycle

Integrate commentary with the existing undo/redo functionality.

When a throw or visit is undone:

- Recalculate affected performance metrics.
- Invalidate associated queued commentary.
- Cancel unnecessary TTS jobs when supported.
- Prevent outdated generated audio from being played.
- Retain reusable cached audio where appropriate.

If a previously announced event is corrected, do not automatically generate an additional corrective joke.

Prevent duplicate commentary when a visit is restored through redo.

Handle match termination, player changes, leg changes, set changes and game restarts correctly.

Queued match-specific announcements must never leak into a new match.

## 19. Remote gameplay

Consider DartScorator's existing remote gameplay architecture.

Commentary decisions should be authoritative and should not be independently randomised by every connected client.

Distribute commentary identifiers and relevant playback information through the existing communication infrastructure.

Avoid:

- Duplicate announcements
- Multiple clients generating identical audio independently
- Audio feedback through WebRTC
- Unnecessary transfer of audio files
- Playback of stale events after reconnection

Allow commentary to be played locally, remotely or on both sides, depending on game configuration.

Respect browser audio playback restrictions.

Do not bypass browser permission or autoplay requirements.

## 20. Administration interface

Create a professional administration section named:

**Dynamic Commentary**

Integrate it visually with the existing DartScorator design.

It should contain the following tabs.

### General Settings

Provide:

- Enable/disable commentary
- Default humour level
- Commentary frequency
- Minimum time between comments
- Maximum comments per minute
- Commentary volume
- Include player names
- Allow negative commentary
- Allow idle commentary
- Allow performance comparisons
- Category selection
- Generation strategy
- Remote playback preferences

Provide selectable frequency presets:

- Rare
- Occasional
- Balanced
- Frequent
- Very frequent

### Voice and TTS

Provide dependent selectors for:

- Language
- TTS engine
- Model
- Voice

Show additional voice controls when supported.

Include:

- Custom preview text
- Generate Preview button
- Audio playback controls
- Generation progress
- Generation duration
- Model availability
- Provider connection status
- Automatic adaptation status
- Optional explicitly configured fallback model

Show a meaningful loading indicator while preview generation is running.

For providers without measurable progress, use an indeterminate progress indicator and display elapsed time.

Do not display invented percentage values.

### Commentary Library

Provide a searchable and filterable table showing:

- Rule name
- Category
- Trigger description
- Game mode
- Humour level
- Language availability
- Number of variants
- Priority
- Enabled status
- Cached audio availability

Allow administrators to:

- Create new rules
- Edit rules
- Enable or disable rules
- Edit commentary texts
- Add additional variants
- Translate commentary
- Test rules
- Preview announcements
- Generate audio for selected rules
- Import JSON
- Export JSON
- Restore default rules

Provide a human-readable rule editor so administrators do not need to manually edit JSON.

### Audio Library and Cache

Display:

- Total available announcements
- Generated announcements
- Missing audio files
- Cache size
- Cache hit rate
- Selected language/model coverage
- Generation queue
- Failed jobs

Provide:

- Generate All Missing Audio
- Generate Selected Categories
- Generate Evergreen Commentary
- Pause Generation
- Resume Generation
- Cancel Pending Jobs
- Retry Failed Jobs
- Clean Unused Cache
- Regenerate Selected Audio

Show real batch progress based on completed jobs versus total jobs.

Show estimated remaining time only when enough measured generation data exists to provide a meaningful estimate.

### Live Debug and Monitoring

Display:

- Current game event
- Matching commentary rules
- Calculated player metrics
- Selected announcement
- Selection reason
- Rejected rules and rejection reasons
- TTS job status
- Generation duration
- Cache hit/miss
- Ready-to-play announcements
- Current audio priority
- Playback eligibility
- Expired announcements
- Last played announcements

Provide detailed but readable explanations such as:

- Skipped: minimum number of darts not reached.
- Skipped: player cooldown active.
- Deferred: standard caller currently speaking.
- Cache hit: existing audio used.
- Generated successfully: original event expired; audio retained for future use.
- Skipped: player average has improved since announcement creation.
- Deferred: TTS provider currently busy.
- Selected: contextual commentary remains relevant.

Allow debug logging to be enabled or disabled.

## 21. Game settings integration

Add a Dynamic Commentary section to the existing game setup interface.

Keep the interface simple for normal users.

Provide:

- Enable commentary
- Humour level
- Commentary frequency
- Commentary language
- TTS engine
- TTS model/voice
- Include player names
- Commentary volume

Use administrator defaults automatically.

Allow authorised game hosts to override permitted settings.

Clearly indicate when audio for the selected model has not yet been prepared.

Show a non-blocking status such as:

“Commentary audio is being prepared. You can start playing immediately.”

Never require completion of audio generation before a match can begin.

If no commentary audio is ready yet, start the match normally without commentary.

## 22. Commentary simulator

Create a dedicated testing interface.

Allow administrators to simulate:

- A score of zero
- Three missed darts
- Low scores
- Score of 180
- Bust
- Missed checkout
- High checkout
- Low average
- Improving average
- Declining average
- Comeback
- Deciding leg
- Match victory
- Idle period
- Cricket events

For each simulated event, display:

- Input metrics
- Matching rules
- Selected commentary
- Selected language
- Selected TTS provider
- Selected model
- Whether audio is cached
- Generation time
- Playback eligibility

Provide a configurable simulated TTS delay.

Include test delays of:

- 1 second
- 5 seconds
- 15 seconds
- 30 seconds
- 60 seconds
- 120 seconds

This must allow testing of delayed commentary without requiring a genuinely slow TTS engine.

Also provide a simulated TTS failure mode and queue-overload mode.

The simulator must not modify real player statistics or active match data.

## 23. Resource management

DartScorator must remain usable on resource-constrained hardware.

Consider deployment on Raspberry Pi and Docker-based systems.

Implement configurable resource limits:

- Maximum simultaneous TTS generation jobs
- Maximum pending generation jobs
- Maximum ready-to-play announcements
- Maximum cache storage size
- Maximum dynamic announcements per match
- Maximum player-specific preparation jobs
- Background generation priority
- Optional generation pause while the system is under heavy load

Where multiple TTS consumers exist, give essential caller functionality and explicitly requested player-name generation appropriate priority over speculative commentary generation.

Prevent unlimited CPU, memory, disk or remote API consumption.

For remote providers with usage-based pricing, provide an option to disable dynamic generation and use pre-generated audio only.

## 24. Error handling

Implement graceful handling of:

- TTS provider unavailable
- Model not installed
- Unsupported language
- Missing voice
- TTS timeout
- TTS generation failure
- Invalid audio file
- Insufficient disk space
- Queue overload
- Missing player data
- Invalid rule configuration
- Missing announcement translation
- Audio playback blocked
- Network interruption
- Browser reconnection
- Application restart

Commentary failures must never cause a match to fail.

Log meaningful errors and expose actionable status information in the administration interface.

## 25. Testing requirements

Add automated tests covering at least:

- Rule evaluation.
- Multiple matching rules.
- Multilingual announcement selection.
- Dynamic placeholder replacement.
- Performance classification.
- Probability and cooldown handling.
- Phrase repetition prevention.
- Audio cache keys.
- Duplicate generation prevention.
- Asynchronous job processing.
- Queue priority.
- Queue limits.
- Delayed TTS generation.
- TTS failures and retries.
- Expired announcements.
- Revalidation before playback.
- Audio priority handling.
- Undo/redo invalidation.
- Match transitions.
- Language changes.
- Provider changes.
- Model and voice changes.
- Remote gameplay event deduplication.
- Application restart and cache persistence.

Specifically test the following scenarios:

### Scenario A – Slow TTS

A player scores zero. TTS generation takes 90 seconds.

Gameplay continues normally. Standard score announcements continue normally. When generation completes, the original event is no longer relevant.

Expected result: the generated audio is cached if reusable, but outdated commentary is not played.

### Scenario B – Long-lived contextual commentary

A player performs significantly below their historical average. TTS generation takes 60 seconds.

The player continues to perform below their historical average.

Expected result: the announcement remains eligible and plays at a suitable opportunity.

### Scenario C – Context changes

A low-average comment is being generated. Before generation completes, the player scores several high visits and improves significantly.

Expected result: the outdated comment is not played.

### Scenario D – Multiple TTS models

Generate English commentary using one TTS engine and model. Change to another model and generate the same text.

Expected result: both audio files are cached independently, and only the selected model is used.

### Scenario E – Language change

Generate commentary in English, then switch to German while English audio is still being generated.

Expected result: English audio may be retained in its cache, but it is not played when German is selected.

### Scenario F – Audio conflict

A funny commentary announcement becomes ready while the regular caller announces a score.

Expected result: commentary waits for a suitable opportunity.

### Scenario G – Undo

A player scores zero, triggering commentary. The player corrects the score using undo.

Expected result: associated commentary is invalidated.

### Scenario H – TTS provider failure

The selected TTS provider becomes unavailable during a match.

Expected result: gameplay and standard caller functionality remain unaffected. Compatible cached commentary continues to work.

### Scenario I – Queue overload

A large number of gameplay events occur while a slow TTS model is generating audio.

Expected result: the queue remains bounded, outdated or low-priority jobs are dropped appropriately, and no commentary backlog is played indiscriminately.

### Scenario J – Match change

A personalised announcement is being generated when the match ends and a new match starts.

Expected result: the old announcement is never automatically played in the new match.

### Scenario K – Cache reuse

A second occurrence of a previously generated commentary phrase is selected.

Expected result: the audio is immediately available without another TTS generation request.

## 26. Documentation

Create or update project documentation describing:

- Commentary architecture
- Configuration options
- Supported TTS providers
- Adding new TTS providers
- Adding languages and voices
- Commentary JSON schema
- Supported indicators
- Available performance metrics
- Rule creation and editing
- Audio generation strategies
- Audio cache management
- Playback scheduling
- Slow TTS behaviour
- Remote gameplay integration
- Debugging and troubleshooting
- Docker and persistent storage requirements

Include in-app descriptions and tooltips explaining the most important settings.

The functionality should be understandable without requiring users to read technical documentation.

## 27. Implementation strategy

Implement the feature in clearly separated phases:

Phase 1: Existing architecture analysis and TTS provider integration.

Phase 2: Game event collection, performance metrics and rule engine.

Phase 3: Background TTS worker, persistent audio cache and generation queue.

Phase 4: Commentary selection and audio playback scheduling.

Phase 5: Multilingual commentary library and JSON integration.

Phase 6: Administration interface and game settings.

Phase 7: Simulator, debug interface and automated tests.

Phase 8: Remote gameplay integration, optimisation and documentation.

Use appropriate database migrations where required.

Preserve compatibility with existing user data and game statistics.

Do not introduce breaking changes to existing gameplay or audio settings.

Inspect existing uncommitted changes before modifying the repository and avoid overwriting unrelated work.

## 28. Definition of done

The implementation is complete when:

- At least 80 meaningful commentary indicators are available, or unsupported indicators are explicitly documented and disabled.
- English and German commentary are available.
- Multiple commentary alternatives exist for each supported indicator.
- TTS engine, language, model and voice are selectable.
- Existing TTS implementations are reused.
- Commentary can use both static and dynamically generated audio.
- TTS generation runs independently of gameplay.
- Slow TTS models are fully supported.
- Generated audio is persistently cached.
- Contextual commentary can play long after its original trigger if still relevant.
- Outdated commentary is never played.
- Normal caller announcements retain priority.
- Commentary does not overlap with essential audio.
- The system prevents excessive repetition.
- Commentary settings are available in the administration interface and game setup.
- A simulator allows testing without playing an actual match.
- Resource limits prevent excessive system consumption.
- Existing game modes and remote gameplay remain functional.
- Automated tests are implemented and executed.
- Documentation is complete.

After implementation, provide a summary of all changes, modified files, database migrations, architectural decisions, supported indicators, unsupported indicators, test results and any remaining limitations.

Do not stop after creating an implementation proposal. Implement the functionality in the existing DartScorator project and verify it through appropriate tests.
