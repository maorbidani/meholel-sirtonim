import {
  createApiHandler,
  generateScriptFromArticle,
} from '../server/geminiService.ts';

export default createApiHandler(generateScriptFromArticle);
