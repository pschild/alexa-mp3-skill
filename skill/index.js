const Alexa = require('ask-sdk');
const express = require('express');
const { ExpressAdapter } = require('ask-sdk-express-adapter');
const fs = require('fs');
const path = require('path');

// ============================================================
// Konfiguration
// ============================================================
const BASE_URL = process.env.BASE_URL;
const PORT = process.env.PORT || 3000;
const MEDIA_DIR = process.env.MEDIA_DIR || '/media';

// ============================================================
// Dynamische Track-Erkennung
// ============================================================
let TRACK_LIST = [];
let TRACKS = {};

function scanMediaDir() {
  try {
    const files = fs.readdirSync(MEDIA_DIR);
    TRACK_LIST = files
      .filter((f) => f.toLowerCase().endsWith('.mp3'))
      .sort()
      .map((filename) => ({
        name: path.basename(filename, '.mp3').toLowerCase(),
        filename: filename,
      }));

    TRACKS = {};
    TRACK_LIST.forEach((track) => {
      TRACKS[track.name] = track.filename;
    });

    console.log(`Media-Ordner gescannt: ${TRACK_LIST.length} Tracks gefunden`);
    TRACK_LIST.forEach((t) => console.log(`  - ${t.name} (${t.filename})`));
  } catch (err) {
    console.error(`Fehler beim Scannen von ${MEDIA_DIR}:`, err.message);
  }
}

// Beim Start einmal scannen
scanMediaDir();

// Ordner überwachen: bei Änderungen neu scannen
fs.watch(MEDIA_DIR, (eventType, filename) => {
  if (filename && filename.toLowerCase().endsWith('.mp3')) {
    console.log(`Dateiänderung erkannt: ${filename} (${eventType}) – scanne neu`);
    scanMediaDir();
  }
});

// ============================================================
// Helper: AudioPlayer-Directive bauen & Track-Navigation
// ============================================================
function getAudioUrl(filename) {
  return `${BASE_URL}/media/${filename}`;
}

function buildPlayDirective(url, token, offsetInMilliseconds = 0) {
  return {
    type: 'AudioPlayer.Play',
    playBehavior: 'REPLACE_ALL',
    audioItem: {
      stream: {
        url: url,
        token: token,
        offsetInMilliseconds: offsetInMilliseconds,
      },
      metadata: {
        title: token,
        subtitle: 'MP3 Player Skill',
      },
    },
  };
}

function buildEnqueueDirective(url, token, expectedPreviousToken) {
  return {
    type: 'AudioPlayer.Play',
    playBehavior: 'ENQUEUE',
    audioItem: {
      stream: {
        url: url,
        token: token,
        expectedPreviousToken: expectedPreviousToken,
        offsetInMilliseconds: 0,
      },
      metadata: {
        title: token,
        subtitle: 'MP3 Player Skill',
      },
    },
  };
}

// Aktuellen Track-Index ermitteln anhand des Tokens
function getCurrentTrackIndex(handlerInput) {
  const token =
    handlerInput.requestEnvelope.context &&
    handlerInput.requestEnvelope.context.AudioPlayer &&
    handlerInput.requestEnvelope.context.AudioPlayer.token;
  if (!token) return 0;
  const index = TRACK_LIST.findIndex((t) => t.name === token);
  return index >= 0 ? index : 0;
}

// Response zum Abspielen eines Tracks per Index bauen
function playTrackByIndex(handlerInput, index) {
  // Wrap-around: am Ende wieder zum Anfang, am Anfang zum Ende
  const wrappedIndex = ((index % TRACK_LIST.length) + TRACK_LIST.length) % TRACK_LIST.length;
  const track = TRACK_LIST[wrappedIndex];
  const url = getAudioUrl(track.filename);

  return handlerInput.responseBuilder
    .addDirective(buildPlayDirective(url, track.name))
    .getResponse();
}

// ============================================================
// Intent Handlers
// ============================================================

const LaunchRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'LaunchRequest';
  },
  handle(handlerInput) {
    const speakOutput = 'Hi! ' +
      'Sage zum Beispiel: Spiele Don Diablo. ' +
      'Oder: Welche Lieder gibt es?';

    return handlerInput.responseBuilder
      .speak(speakOutput)
      .reprompt('Welches Lied soll ich abspielen?')
      .getResponse();
  },
};

// Intent: Musik abspielen
const PlayAudioIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      Alexa.getIntentName(handlerInput.requestEnvelope) === 'PlayAudioIntent'
    );
  },
  handle(handlerInput) {
    const trackSlot = handlerInput.requestEnvelope.request.intent.slots.trackName;

    // Aufgelösten Wert aus Slot Resolution lesen (Synonym → definierter Value)
    let trackName = null;
    if (trackSlot) {
      const resolutions = trackSlot.resolutions &&
        trackSlot.resolutions.resolutionsPerAuthority;
      if (resolutions) {
        const match = resolutions.find(
          (r) => r.status && r.status.code === 'ER_SUCCESS_MATCH'
        );
        if (match && match.values && match.values.length > 0) {
          trackName = match.values[0].value.name.toLowerCase();
        }
      }
      // Fallback auf den gesprochenen Wert, falls keine Resolution
      if (!trackName && trackSlot.value) {
        trackName = trackSlot.value.toLowerCase();
      }
    }

    if (!trackName || !TRACKS[trackName]) {
      const available = Object.keys(TRACKS).join(', ');
      return handlerInput.responseBuilder
        .speak(`Ich kenne dieses Lied nicht. Verfügbar sind: ${available}`)
        .reprompt('Welches Lied soll ich abspielen?')
        .getResponse();
    }

    const filename = TRACKS[trackName];
    const url = getAudioUrl(filename);
    const token = trackName;

    return handlerInput.responseBuilder
      .addDirective(buildPlayDirective(url, token))
      .withShouldEndSession(true)
      .getResponse();
  },
};

// Intent: Liste verfügbarer Tracks
const ListTracksIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      Alexa.getIntentName(handlerInput.requestEnvelope) === 'ListTracksIntent'
    );
  },
  handle(handlerInput) {
    const uniqueTracks = [...new Set(Object.keys(TRACKS))];
    const list = uniqueTracks.join(', ');
    return handlerInput.responseBuilder
      .speak(`Folgende Titel sind verfügbar: ${list}`)
      .reprompt('Welches Lied soll ich abspielen?')
      .getResponse();
  },
};

// ============================================================
// Amazon Built-In Audio Intents (WICHTIG für AudioPlayer!)
// ============================================================

const PauseIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      (Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.PauseIntent' ||
       Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.CancelIntent' ||
       Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.StopIntent')
    );
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder
      .addDirective({
        type: 'AudioPlayer.Stop',
      })
      .getResponse();
  },
};

const ResumeIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.ResumeIntent'
    );
  },
  handle(handlerInput) {
    // Offset aus Session/DB holen – hier vereinfacht bei 0
    const sessionAttributes = handlerInput.attributesManager.getSessionAttributes();
    const token = sessionAttributes.lastToken || 'lied eins';
    const offset = sessionAttributes.lastOffset || 0;
    const filename = TRACKS[token] || Object.values(TRACKS)[0];
    const url = getAudioUrl(filename);

    return handlerInput.responseBuilder
      .addDirective(buildPlayDirective(url, token, offset))
      .withShouldEndSession(true)
      .getResponse();
  },
};

// Intent: Nächster Track
const NextIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.NextIntent'
    );
  },
  handle(handlerInput) {
    const currentIndex = getCurrentTrackIndex(handlerInput);
    console.log(`Next: aktueller Index ${currentIndex}, wechsle zu ${currentIndex + 1}`);
    return playTrackByIndex(handlerInput, currentIndex + 1);
  },
};

// Intent: Vorheriger Track
const PreviousIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.PreviousIntent'
    );
  },
  handle(handlerInput) {
    const currentIndex = getCurrentTrackIndex(handlerInput);
    console.log(`Previous: aktueller Index ${currentIndex}, wechsle zu ${currentIndex - 1}`);
    return playTrackByIndex(handlerInput, currentIndex - 1);
  },
};

// ============================================================
// AudioPlayer Event-Handler (Pflicht bei AudioPlayer-Interface)
// ============================================================

const AudioPlayerEventHandler = {
  canHandle(handlerInput) {
    return handlerInput.requestEnvelope.request.type.startsWith('AudioPlayer.');
  },
  handle(handlerInput) {
    const audioPlayerEventName = handlerInput.requestEnvelope.request.type;
    const currentToken = handlerInput.requestEnvelope.request.token;
    console.log(`AudioPlayer Event: ${audioPlayerEventName}, Token: ${currentToken}`);

    switch (audioPlayerEventName) {
      case 'AudioPlayer.PlaybackStarted':
        console.log('Playback gestartet');
        break;
      case 'AudioPlayer.PlaybackFinished':
        console.log('Playback beendet');
        break;
      case 'AudioPlayer.PlaybackStopped':
        const offset = handlerInput.requestEnvelope.request.offsetInMilliseconds;
        console.log(`Playback gestoppt bei ${offset}ms, Token: ${currentToken}`);
        break;
      case 'AudioPlayer.PlaybackNearlyFinished': {
        // Nächsten Track in die Warteschlange legen
        const currentIndex = TRACK_LIST.findIndex((t) => t.name === currentToken);
        const nextIndex = (currentIndex + 1) % TRACK_LIST.length;
        const nextTrack = TRACK_LIST[nextIndex];
        const nextUrl = getAudioUrl(nextTrack.filename);

        console.log(`Playback fast beendet – enqueue nächsten Track: ${nextTrack.name}`);

        return handlerInput.responseBuilder
          .addDirective(buildEnqueueDirective(nextUrl, nextTrack.name, currentToken))
          .getResponse();
      }
      case 'AudioPlayer.PlaybackFailed':
        console.log('Playback fehlgeschlagen:', 
          handlerInput.requestEnvelope.request.error);
        break;
    }

    return handlerInput.responseBuilder.getResponse();
  },
};

// ============================================================
// PlaybackController Events (Hardware-Buttons)
// ============================================================

const PlaybackControllerHandler = {
  canHandle(handlerInput) {
    return handlerInput.requestEnvelope.request.type
      .startsWith('PlaybackController.');
  },
  handle(handlerInput) {
    const eventName = handlerInput.requestEnvelope.request.type;
    const currentIndex = getCurrentTrackIndex(handlerInput);

    switch (eventName) {
      case 'PlaybackController.NextCommandIssued':
        console.log('Hardware-Button: Nächster Track');
        return playTrackByIndex(handlerInput, currentIndex + 1);
      case 'PlaybackController.PreviousCommandIssued':
        console.log('Hardware-Button: Vorheriger Track');
        return playTrackByIndex(handlerInput, currentIndex - 1);
      default:
        // PlayCommandIssued, PauseCommandIssued etc.
        return handlerInput.responseBuilder.getResponse();
    }
  },
};

// ============================================================
// System Exception Handler
// ============================================================

const SystemExceptionHandler = {
  canHandle(handlerInput) {
    return handlerInput.requestEnvelope.request.type 
      === 'System.ExceptionEncountered';
  },
  handle(handlerInput) {
    console.log('System Exception:', 
      JSON.stringify(handlerInput.requestEnvelope.request));
    return handlerInput.responseBuilder.getResponse();
  },
};

// ============================================================
// Session Ended
// ============================================================

const SessionEndedRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) 
      === 'SessionEndedRequest';
  },
  handle(handlerInput) {
    console.log('Session ended:', 
      JSON.stringify(handlerInput.requestEnvelope.request));
    return handlerInput.responseBuilder.getResponse();
  },
};

// ============================================================
// Fallback & Error
// ============================================================

const FallbackIntentHandler = {
  canHandle(handlerInput) {
    return (
      Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest' &&
      Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.FallbackIntent'
    );
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder
      .speak('Das habe ich nicht verstanden. Sage: Spiele Don Diablo.')
      .reprompt('Welches Lied soll ich abspielen?')
      .getResponse();
  },
};

const ErrorHandler = {
  canHandle() {
    return true;
  },
  handle(handlerInput, error) {
    console.error('Error:', error.message);
    console.error('Stack:', error.stack);
    return handlerInput.responseBuilder
      .speak('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')
      .getResponse();
  },
};

// ============================================================
// Skill Builder
// ============================================================

const skill = Alexa.SkillBuilders.custom()
  .addRequestHandlers(
    LaunchRequestHandler,
    PlayAudioIntentHandler,
    ListTracksIntentHandler,
    PauseIntentHandler,
    ResumeIntentHandler,
    NextIntentHandler,
    PreviousIntentHandler,
    AudioPlayerEventHandler,
    PlaybackControllerHandler,
    SystemExceptionHandler,
    SessionEndedRequestHandler,
    FallbackIntentHandler
  )
  .addErrorHandlers(ErrorHandler)
  .create();

// ============================================================
// Express Server mit ASK Express Adapter
// ============================================================

const app = express();
const adapter = new ExpressAdapter(skill, false, false);

app.use('/alexa', (req, res, next) => {
  console.log('Method:', req.method);
  next();
});

// Alexa Skill Endpoint
app.post('/alexa', adapter.getRequestHandlers());

// Health Check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Alexa Skill Server läuft auf Port ${PORT}`);
  console.log(`Base URL für Media: ${BASE_URL}`);
});