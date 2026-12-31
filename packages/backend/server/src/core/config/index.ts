import './config';

import { Module } from '@nestjs/common';

import { DeployInfoController } from './deploy-info';
import { FeatureFlagsController } from './feature-flags';
import {
  AppConfigResolver,
  ServerConfigResolver,
  ServerFeatureConfigResolver,
} from './resolver';
import { ServerService } from './service';
import { SpecsController } from './specs';

@Module({
  providers: [ServerService],
  exports: [ServerService],
})
export class ServerConfigModule {}
@Module({
  imports: [ServerConfigModule],
  providers: [
    ServerConfigResolver,
    ServerFeatureConfigResolver,
    AppConfigResolver,
  ],
  controllers: [DeployInfoController, FeatureFlagsController, SpecsController],
})
export class ServerConfigResolverModule {}
export type { DeployInfo } from './deploy-info';
export { readDeployInfo } from './deploy-info';
export { ServerService };
export { ServerFeature } from './types';
