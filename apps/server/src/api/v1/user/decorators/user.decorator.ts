import { ExecutionContext, createParamDecorator } from '@nestjs/common';

import { User } from '@/core/user/entities/user.entity';

export const GetUser = createParamDecorator((_data, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<Request & { user?: User }>();
  return req.user;
});
