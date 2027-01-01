import { feature, FactsOfModels, type ModelFacts } from '@vibeness/sdk/window/internal';

export default feature((v) => {
  v.add(FactsOfModels, (models) => v.call<Array<ModelFacts | null>>('of', { models: models.map(({ id, name, about }) => ({ id, name, about })) }));
});
