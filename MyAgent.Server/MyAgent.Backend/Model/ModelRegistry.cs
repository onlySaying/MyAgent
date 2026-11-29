using System.Reflection;
using MyAgent.Backend.Model.Attributes;

namespace MyAgent.Backend.Model;

public sealed class ModelRegistry
{
	// 어셈블리에서 [AgentModel] 어트리뷰트가 붙은 클래스를 스캔하여 Model 목록을 관리합니다.

	private readonly List<IModel> Models = [];
		// 등록된(비레거시) Model 목록입니다.

	public IReadOnlyList<IModel> CurrentModels => Models;
		// 현재(비레거시) Model 목록입니다.

	public IModel? FindById(string Id) => Models.FirstOrDefault(M => M.Id == Id);
		// ID로 Model을 찾습니다.

	public void DiscoverModels(params Assembly[] Assemblies)
	{
		// 지정된 어셈블리에서 [AgentModel] 클래스를 스캔합니다.
		// 레거시 Model은 제외하고, Order 속성 기준으로 정렬합니다.

		List<(IModel Model, int Order)> Discovered = [];

		foreach (Assembly Asm in Assemblies)
		{
			foreach (Type Type in Asm.GetTypes())
			{
				AgentModelAttribute? Attr = Type.GetCustomAttribute<AgentModelAttribute>();
				if (Attr is null)
					continue;

				if (!typeof(IModel).IsAssignableFrom(Type))
					continue;

				if (Activator.CreateInstance(Type) is IModel Model && !Attr.bIsLegacy)
					Discovered.Add((Model, Attr.Order));
			}
		}

		Discovered.Sort((A, B) => A.Order.CompareTo(B.Order));
		Models.AddRange(Discovered.Select(E => E.Model));
	}
}
