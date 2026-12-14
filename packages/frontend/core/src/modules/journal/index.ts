import { type Framework } from '@notesgraph/infra';

import { DocScope, DocService, DocsService } from '../doc';
import { ProjectsService } from '../projects';
import { TemplateDocService } from '../template-doc';
import { WorkspaceScope } from '../workspace';
import { JournalService } from './services/journal';
import { JournalDocService } from './services/journal-doc';
import { JournalStore } from './store/journal';

export {
  JOURNAL_DATE_FORMAT,
  JournalService,
  type MaybeDate,
} from './services/journal';
export { JournalDocService } from './services/journal-doc';
export { suggestJournalDate } from './suggest-journal-date';
export { SkyScene } from './weather/sky-scene';
export { searchPlaces, useForecast } from './weather/use-weather';
export {
  clockLabel,
  type DayWeather,
  dayWeather,
  degrees,
  type Garment,
  hourLabel,
  type Outfit,
  type OutfitExtra,
  outfitFor,
  outfitReasons,
  resolveWeatherUnit,
  skyFor,
  WEATHER_WORDS,
  weatherGlyph,
  weatherLine,
  type WeatherPlace,
  type WeatherUnit,
  type WeatherUnitSetting,
} from './weather/weather';

export function configureJournalModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(JournalService, [
      JournalStore,
      DocsService,
      TemplateDocService,
      ProjectsService,
    ])
    .store(JournalStore, [DocsService])
    .scope(DocScope)
    .service(JournalDocService, [DocService, JournalService]);
}
