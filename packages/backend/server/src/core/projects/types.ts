import {
  Field,
  ID,
  InputType,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';

export enum ProjectMemberRoleType {
  member = 'member',
  admin = 'admin',
}

registerEnumType(ProjectMemberRoleType, {
  name: 'ProjectMemberRole',
});

@ObjectType()
export class ProjectMemberType {
  @Field()
  userId!: string;

  @Field(() => ProjectMemberRoleType)
  role!: ProjectMemberRoleType;

  @Field()
  createdAt!: Date;
}

@ObjectType()
export class ProjectType {
  @Field(() => ID)
  id!: string;

  @Field()
  workspaceId!: string;

  @Field()
  name!: string;

  @Field()
  createdBy!: string;

  @Field()
  createdAt!: Date;

  /** The project this one is nested under; null for a top-level project. */
  @Field(() => String, { nullable: true })
  parentId!: string | null;
}

@InputType()
export class CreateProjectInput {
  @Field()
  workspaceId!: string;

  @Field()
  name!: string;

  /** Nest the new project under this one; omit for a top-level project. */
  @Field(() => String, { nullable: true })
  parentId?: string | null;
}

@InputType()
export class SetProjectParentInput {
  @Field()
  projectId!: string;

  /** The new parent; null or omitted makes the project top level. */
  @Field(() => String, { nullable: true })
  parentId?: string | null;
}

@InputType()
export class ConvertDocToProjectInput {
  @Field()
  workspaceId!: string;

  @Field()
  name!: string;

  /** The doc being converted; becomes the first member of the new project. */
  @Field()
  docId!: string;

  /** Additional related docs (links/backlinks) to bring in alongside `docId`. */
  @Field(() => [String])
  relatedDocIds!: string[];
}

@InputType()
export class AddProjectMemberInput {
  @Field()
  projectId!: string;

  @Field()
  userId!: string;

  @Field(() => ProjectMemberRoleType, { nullable: true })
  role?: ProjectMemberRoleType;
}
