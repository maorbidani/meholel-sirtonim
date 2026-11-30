import {
  createApiHandler,
  generateSceneVisual,
} from '../server/geminiService.ts';

export default createApiHandler(generateSceneVisual);
