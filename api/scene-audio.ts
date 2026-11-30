import {
  createApiHandler,
  generateSceneAudio,
} from '../server/geminiService.ts';

export default createApiHandler(generateSceneAudio);
